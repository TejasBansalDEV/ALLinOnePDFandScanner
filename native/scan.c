/* Document-scanner image processing. Compiled to WebAssembly with Emscripten.
 * All images are 8-bit RGBA unless noted. No dependencies beyond libc/libm. */
#include <emscripten.h>
#include <math.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

#define API EMSCRIPTEN_KEEPALIVE
#define PI 3.14159265358979323846f
#define MINI(a, b) ((a) < (b) ? (a) : (b))
#define MAXI(a, b) ((a) > (b) ? (a) : (b))

static inline int clampi(int v, int lo, int hi) { return v < lo ? lo : v > hi ? hi : v; }
static inline float clampf(float v, float lo, float hi) { return v < lo ? lo : v > hi ? hi : v; }
static inline uint8_t u8(float v) { return (uint8_t)clampf(v + 0.5f, 0.f, 255.f); }
static inline int luma(const uint8_t *p) { return (p[0] * 77 + p[1] * 150 + p[2] * 29) >> 8; }

API uint8_t *img_alloc(int bytes) { return (uint8_t *)malloc((size_t)bytes); }
API void img_free(void *p) { free(p); }

/* ------------------------------------------------------------------ */
/* Small filters on single-channel planes                              */

static void blur3(uint8_t *a, int w, int h, uint8_t *tmp) {
  for (int y = 0; y < h; y++)
    for (int x = 0; x < w; x++) {
      const uint8_t *r = a + y * w;
      tmp[y * w + x] = (r[MAXI(x - 1, 0)] + 2 * r[x] + r[MINI(x + 1, w - 1)] + 2) >> 2;
    }
  for (int y = 0; y < h; y++) {
    const uint8_t *u = tmp + MAXI(y - 1, 0) * w, *m = tmp + y * w, *d = tmp + MINI(y + 1, h - 1) * w;
    for (int x = 0; x < w; x++) a[y * w + x] = (u[x] + 2 * m[x] + d[x] + 2) >> 2;
  }
}

/* Separable min or max over a (2r+1) square. */
static void rank_filter(uint8_t *a, int w, int h, int r, int want_max, uint8_t *tmp) {
  for (int y = 0; y < h; y++)
    for (int x = 0; x < w; x++) {
      uint8_t v = a[y * w + x];
      for (int k = MAXI(x - r, 0); k <= MINI(x + r, w - 1); k++) {
        uint8_t q = a[y * w + k];
        if (want_max ? q > v : q < v) v = q;
      }
      tmp[y * w + x] = v;
    }
  for (int y = 0; y < h; y++)
    for (int x = 0; x < w; x++) {
      uint8_t v = tmp[y * w + x];
      for (int k = MAXI(y - r, 0); k <= MINI(y + r, h - 1); k++) {
        uint8_t q = tmp[k * w + x];
        if (want_max ? q > v : q < v) v = q;
      }
      a[y * w + x] = v;
    }
}

/* ------------------------------------------------------------------ */
/* Document quad detection                                             */

typedef struct { float t, r, c, s; float votes; int border; } Line;

static int intersect(const Line *a, const Line *b, float *x, float *y) {
  float d = a->c * b->s - a->s * b->c;
  if (fabsf(d) < 0.05f) return 0;
  *x = (a->r * b->s - b->r * a->s) / d;
  *y = (b->r * a->c - a->r * b->c) / d;
  return 1;
}

typedef struct { int w, h; const float *gx, *gy, *mag; const uint8_t *edge; float ref; } Grad;

/* Share of a side that sits on an edge pointing the right way. */
static float side_support(const Grad *g, float x0, float y0, float x1, float y1) {
  float dx = x1 - x0, dy = y1 - y0, len = sqrtf(dx * dx + dy * dy);
  if (len < 8) return 0;
  float nx = -dy / len, ny = dx / len, hit = 0;
  int n = MAXI(16, (int)(len / 4));
  for (int i = 0; i < n; i++) {
    float t = (i + 0.5f) / n, px = x0 + dx * t, py = y0 + dy * t;
    if (px < 2.5f || py < 2.5f || px > g->w - 3.5f || py > g->h - 3.5f) { hit += 0.42f; continue; }
    float best = 0;
    for (int k = -2; k <= 2; k++) {
      int xi = clampi((int)(px + nx * k + 0.5f), 0, g->w - 1), yi = clampi((int)(py + ny * k + 0.5f), 0, g->h - 1);
      int idx = yi * g->w + xi;
      if (!g->edge[idx]) continue;
      float m = g->mag[idx] + 1e-3f, al = fabsf(g->gx[idx] * nx + g->gy[idx] * ny) / m;
      if (al > 0.9f) { float v = 0.6f + 0.4f * MINI(1.f, m / g->ref); if (v > best) best = v; }
    }
    hit += best;
  }
  return hit / n;
}

static void gradients(uint8_t **pl, int w, int h, float *gx, float *gy, float *mag) {
  for (int y = 0; y < h; y++)
    for (int x = 0; x < w; x++) {
      int i = y * w + x;
      gx[i] = gy[i] = mag[i] = 0;
      if (x < 1 || y < 1 || x >= w - 1 || y >= h - 1) continue;
      for (int c = 0; c < 3; c++) {
        const uint8_t *a = pl[c] + i;
        float X = (a[1 - w] + 2 * a[1] + a[1 + w]) - (a[-1 - w] + 2 * a[-1] + a[-1 + w]);
        float Y = (a[w - 1] + 2 * a[w] + a[w + 1]) - (a[-w - 1] + 2 * a[-w] + a[-w + 1]);
        float m = sqrtf(X * X + Y * Y);
        if (m > mag[i]) { mag[i] = m; gx[i] = X; gy[i] = Y; }
      }
    }
}

/* Re-fit one side to the strongest nearby gradient, with sub-pixel peaks. */
static void refine_side(const Grad *g, float x0, float y0, float x1, float y1, Line *out) {
  float dx = x1 - x0, dy = y1 - y0, len = sqrtf(dx * dx + dy * dy) + 1e-6f;
  float nx = -dy / len, ny = dx / len;
  enum { N = 64 };
  float ts[N], os[N], ws[N];
  int n = 0;
  for (int i = 0; i < N; i++) {
    float t = 0.04f + 0.92f * (i + 0.5f) / N, px = x0 + dx * t, py = y0 + dy * t, v[11];
    if (px < 6 || py < 6 || px > g->w - 7 || py > g->h - 7) continue;
    int bi = -1;
    for (int k = 0; k < 11; k++) {
      int xi = (int)(px + nx * (k - 5) + 0.5f), yi = (int)(py + ny * (k - 5) + 0.5f), id;
      xi = clampi(xi, 0, g->w - 1); yi = clampi(yi, 0, g->h - 1); id = yi * g->w + xi;
      v[k] = fabsf(g->gx[id] * nx + g->gy[id] * ny);
      if (k > 0 && k < 10 && (bi < 0 || v[k] > v[bi])) bi = k;
    }
    if (bi < 1 || bi > 9 || v[bi] < g->ref * 0.25f) continue;
    float a = v[bi - 1], b = v[bi], c = v[bi + 1], den = a - 2 * b + c;
    float sub = fabsf(den) > 1e-3f ? clampf(0.5f * (a - c) / den, -1, 1) : 0;
    ts[n] = t * len; os[n] = bi - 5 + sub; ws[n] = 1; n++;
  }
  float A = 0, B = 0; /* offset = A + B * t */
  if (n >= 10)
    for (int it = 0; it < 6; it++) {
      double sw = 0, st = 0, so = 0, stt = 0, sto = 0;
      for (int i = 0; i < n; i++) { sw += ws[i]; st += ws[i] * ts[i]; so += ws[i] * os[i]; stt += ws[i] * ts[i] * ts[i]; sto += ws[i] * ts[i] * os[i]; }
      double d = sw * stt - st * st;
      if (fabs(d) < 1e-6) break;
      B = (float)((sw * sto - st * so) / d); A = (float)((so - B * st) / sw);
      for (int i = 0; i < n; i++) { float e = os[i] - A - B * ts[i]; ws[i] = 1.f / (1.f + e * e * 2.f); }
    }
  float ax = x0 + nx * A, ay = y0 + ny * A, bx = x1 + nx * (A + B * len), by = y1 + ny * (A + B * len);
  float ex = bx - ax, ey = by - ay, el = sqrtf(ex * ex + ey * ey) + 1e-6f;
  out->c = -ey / el; out->s = ex / el; out->r = ax * out->c + ay * out->s; out->border = 0; out->votes = 0; out->t = 0;
}

/* Finds the page outline in a small preview (long side about 400 px).
 * out[0..7] = TL,TR,BR,BL as x,y; out[8] = confidence 0..1. Returns 1 when found. */
API int detect_quad(const uint8_t *rgba, int w, int h, float *out) {
  int n = w * h, found = 0;
  uint8_t *mem = malloc((size_t)n * 8), *tmp = mem + n * 6, *edge = mem + n * 7;
  uint8_t *cl[3] = {mem, mem + n, mem + 2 * n}, *sh[3] = {mem + 3 * n, mem + 4 * n, mem + 5 * n};
  float *fm = malloc(sizeof(float) * n * 6);
  float *gx = fm, *gy = fm + n, *mag = fm + 2 * n, *gx2 = fm + 3 * n, *gy2 = fm + 4 * n, *mag2 = fm + 5 * n;
  int r = MAXI(2, MAXI(w, h) / 90);
  for (int c = 0; c < 3; c++) {
    for (int i = 0; i < n; i++) sh[c][i] = rgba[i * 4 + c];
    blur3(sh[c], w, h, tmp);
    memcpy(cl[c], sh[c], n);
    /* closing removes dark print on light paper, leaving the page outline */
    rank_filter(cl[c], w, h, r, 1, tmp);
    rank_filter(cl[c], w, h, r, 0, tmp);
    blur3(cl[c], w, h, tmp);
  }
  gradients(cl, w, h, gx, gy, mag);
  gradients(sh, w, h, gx2, gy2, mag2);

  int hist[1024] = {0}, acc = 0, hi = 1023;
  for (int i = 0; i < n; i++) hist[clampi((int)mag[i], 0, 1023)]++;
  while (hi > 24 && acc < n * 0.07f) acc += hist[hi--];
  float th = MAXI(24, hi), tlow = th * 0.45f;
  memset(edge, 0, n);
  for (int y = 2; y < h - 2; y++)
    for (int x = 2; x < w - 2; x++) {
      int i = y * w + x;
      if (mag[i] < tlow) continue;
      float ax = fabsf(gx[i]), ay = fabsf(gy[i]);
      int o = ax > ay * 2.414f ? 1 : ay > ax * 2.414f ? w : (gx[i] * gy[i] > 0 ? w + 1 : w - 1);
      if (mag[i] >= mag[i + o] && mag[i] >= mag[i - o]) edge[i] = 1;
    }

  enum { TB = 360 };
  int diag = (int)sqrtf((float)(w * w + h * h)) + 2, RB = 2 * diag + 1;
  float *hs = calloc((size_t)TB * RB, sizeof(float)), ct[TB], st[TB];
  for (int t = 0; t < TB; t++) { ct[t] = cosf(t * PI / TB); st[t] = sinf(t * PI / TB); }
  for (int y = 2; y < h - 2; y++)
    for (int x = 2; x < w - 2; x++) {
      int i = y * w + x;
      if (!edge[i]) continue;
      float a = atan2f(gy[i], gx[i]);
      if (a < 0) a += PI;
      int t0 = (int)(a * TB / PI + 0.5f);
      float wt = MINI(1.f, mag[i] / th) + 0.15f;
      for (int k = -7; k <= 7; k++) {
        int t = ((t0 + k) % TB + TB) % TB;
        hs[t * RB + (int)(x * ct[t] + y * st[t] + diag + 0.5f)] += wt;
      }
    }

  enum { ML = 26 };
  Line L[ML + 4];
  int nl = 0;
  float top = 0;
  while (nl < ML) {
    int bt = 0, br = 0;
    float bv = 0;
    for (int t = 0; t < TB; t++)
      for (int q = 1; q < RB - 1; q++) {
        float v = hs[t * RB + q];
        if (v > bv) { bv = v; bt = t; br = q; }
      }
    if (nl == 0) top = bv;
    if (bv < MINI(w, h) * 0.12f || bv < top * 0.12f) break;
    L[nl++] = (Line){bt * PI / TB, br - diag, ct[bt], st[bt], bv, 0};
    for (int k = -10; k <= 10; k++) { /* clear the neighbourhood, wrapping theta */
      int t = bt + k, q0 = br;
      if (t < 0) { t += TB; q0 = 2 * diag - br; }
      if (t >= TB) { t -= TB; q0 = 2 * diag - br; }
      for (int q = MAXI(0, q0 - 7); q <= MINI(RB - 1, q0 + 7); q++) hs[t * RB + q] = 0;
    }
  }
  L[nl++] = (Line){0, 0, 1, 0, 0, 1}; L[nl++] = (Line){0, w - 1, 1, 0, 0, 1};
  L[nl++] = (Line){PI / 2, 0, 0, 1, 0, 1}; L[nl++] = (Line){PI / 2, h - 1, 0, 1, 0, 1};

  Grad g = {w, h, gx, gy, mag, edge, th};
  typedef struct { int a, b; float ang; } Pair;
  Pair *P = malloc(sizeof(Pair) * (ML + 4) * (ML + 4) / 2);
  int np = 0;
  for (int i = 0; i < nl; i++)
    for (int j = i + 1; j < nl; j++) {
      float d = fabsf(L[i].t - L[j].t);
      if (d > PI / 2) d = PI - d;
      if (d > 0.62f) continue;
      float s = fabsf(L[i].t - L[j].t) > PI / 2 ? -1.f : 1.f;
      if (fabsf(L[i].r - s * L[j].r) < MINI(w, h) * 0.12f && d < 0.12f) continue;
      float m = (L[i].t + L[j].t) / 2;
      if (s < 0) m = fmodf(m + PI / 2, PI);
      P[np++] = (Pair){i, j, m};
    }
  float best = 0, bq[8] = {0}, bsup = 0;
  for (int i = 0; i < np; i++)
    for (int j = i + 1; j < np; j++) {
      float d = fabsf(P[i].ang - P[j].ang);
      if (d > PI / 2) d = PI - d;
      if (d < 0.75f) continue;
      const Line *a = &L[P[i].a], *b = &L[P[i].b], *c = &L[P[j].a], *e = &L[P[j].b];
      if (a->border + b->border + c->border + e->border > 2) continue;
      float q[8];
      if (!intersect(a, c, &q[0], &q[1]) || !intersect(a, e, &q[2], &q[3]) || !intersect(b, e, &q[4], &q[5]) || !intersect(b, c, &q[6], &q[7])) continue;
      int ok = 1, sgn = 0;
      float area = 0;
      for (int k = 0; k < 4 && ok; k++) {
        float x = q[k * 2], y = q[k * 2 + 1];
        if (x < -0.2f * w || y < -0.2f * h || x > 1.2f * w || y > 1.2f * h) ok = 0;
        int n1 = (k + 1) & 3, n2 = (k + 2) & 3;
        float ux = q[n1 * 2] - x, uy = q[n1 * 2 + 1] - y, vx = q[n2 * 2] - q[n1 * 2], vy = q[n2 * 2 + 1] - q[n1 * 2 + 1];
        float cr = ux * vy - uy * vx, sn = cr / (sqrtf((ux * ux + uy * uy) * (vx * vx + vy * vy)) + 1e-3f);
        if (fabsf(sn) < 0.6f) ok = 0;
        if (k == 0) sgn = cr > 0 ? 1 : -1; else if ((cr > 0 ? 1 : -1) != sgn) ok = 0;
        area += x * q[n1 * 2 + 1] - q[n1 * 2] * y;
      }
      area = fabsf(area) * 0.5f / n;
      if (!ok || area < 0.08f) continue;
      float bound = powf(MINI(area, 1.f), 0.22f);
      if (bound <= best) continue;
      float sup[4], mn = 1, av = 0;
      for (int k = 0; k < 4; k++) {
        int m = (k + 1) & 3;
        sup[k] = side_support(&g, q[k * 2], q[k * 2 + 1], q[m * 2], q[m * 2 + 1]);
        mn = MINI(mn, sup[k]); av += sup[k] * 0.25f;
      }
      if (mn < 0.3f) continue;
      float score = (0.6f * av + 0.4f * mn) * bound;
      if (score > best) { best = score; bsup = 0.5f * (av + mn); memcpy(bq, q, sizeof bq); }
    }
  if (best > 0.34f && bsup > 0.45f) {
    Grad g2 = {w, h, gx2, gy2, mag2, edge, th};
    Line rl[4];
    for (int k = 0; k < 4; k++) {
      int m = (k + 1) & 3;
      refine_side(&g2, bq[k * 2], bq[k * 2 + 1], bq[m * 2], bq[m * 2 + 1], &rl[k]);
    }
    float q[8];
    int ok = 1;
    for (int k = 0; k < 4; k++) ok &= intersect(&rl[(k + 3) & 3], &rl[k], &q[k * 2], &q[k * 2 + 1]);
    if (ok) for (int k = 0; k < 8; k++) if (fabsf(q[k] - bq[k]) > 8) ok = 0;
    if (ok) memcpy(bq, q, sizeof bq);
    /* order: clockwise from the corner nearest the top left */
    float area = 0;
    for (int k = 0; k < 4; k++) { int m = (k + 1) & 3; area += bq[k * 2] * bq[m * 2 + 1] - bq[m * 2] * bq[k * 2 + 1]; }
    if (area < 0) { float t0 = bq[2], t1 = bq[3]; bq[2] = bq[6]; bq[3] = bq[7]; bq[6] = t0; bq[7] = t1; }
    int s = 0;
    for (int k = 1; k < 4; k++) if (bq[k * 2] + bq[k * 2 + 1] < bq[s * 2] + bq[s * 2 + 1]) s = k;
    for (int k = 0; k < 4; k++) {
      out[k * 2] = clampf(bq[((k + s) & 3) * 2], 0, w - 1);
      out[k * 2 + 1] = clampf(bq[((k + s) & 3) * 2 + 1], 0, h - 1);
    }
    out[8] = clampf((bsup - 0.4f) / 0.5f, 0.05f, 1);
    found = 1;
  }
  free(P); free(hs); free(fm); free(mem);
  return found;
}

/* ------------------------------------------------------------------ */
/* Geometry                                                            */

/* Maps the source quad (TL,TR,BR,BL) onto a dw x dh image. */
API void warp_quad(const uint8_t *src, int sw, int sh, const float *q, uint8_t *dst, int dw, int dh) {
  double x0 = q[0], y0 = q[1], x1 = q[2], y1 = q[3], x2 = q[4], y2 = q[5], x3 = q[6], y3 = q[7];
  double dx1 = x1 - x2, dx2 = x3 - x2, dy1 = y1 - y2, dy2 = y3 - y2, sx = x0 - x1 + x2 - x3, sy = y0 - y1 + y2 - y3;
  double g = 0, hh = 0, den = dx1 * dy2 - dx2 * dy1;
  if (fabs(den) > 1e-9) { g = (sx * dy2 - dx2 * sy) / den; hh = (dx1 * sy - sx * dy1) / den; }
  double a = x1 - x0 + g * x1, b = x3 - x0 + hh * x3, d = y1 - y0 + g * y1, e = y3 - y0 + hh * y3;
  double lw = MAXI(hypot(x1 - x0, y1 - y0), hypot(x2 - x3, y2 - y3)), lh = MAXI(hypot(x3 - x0, y3 - y0), hypot(x2 - x1, y2 - y1));
  int ss = clampi((int)ceil(MAXI(lw / dw, lh / dh) - 0.25), 1, 4);
  for (int y = 0; y < dh; y++) {
    uint8_t *o = dst + (size_t)y * dw * 4;
    for (int x = 0; x < dw; x++, o += 4) {
      float R = 0, G = 0, B = 0;
      for (int j = 0; j < ss; j++)
        for (int i = 0; i < ss; i++) {
          double u = (x + (i + 0.5) / ss) / dw, v = (y + (j + 0.5) / ss) / dh, z = 1.0 / (g * u + hh * v + 1.0);
          float fx = clampf((float)((a * u + b * v + x0) * z) - 0.5f, 0, sw - 1.001f), fy = clampf((float)((d * u + e * v + y0) * z) - 0.5f, 0, sh - 1.001f);
          int ix = (int)fx, iy = (int)fy;
          float tx = fx - ix, ty = fy - iy;
          const uint8_t *p = src + ((size_t)iy * sw + ix) * 4, *p2 = p + (iy + 1 < sh ? sw * 4 : 0);
          int s = ix + 1 < sw ? 4 : 0;
          float w00 = (1 - tx) * (1 - ty), w10 = tx * (1 - ty), w01 = (1 - tx) * ty, w11 = tx * ty;
          R += p[0] * w00 + p[s] * w10 + p2[0] * w01 + p2[s] * w11;
          G += p[1] * w00 + p[s + 1] * w10 + p2[1] * w01 + p2[s + 1] * w11;
          B += p[2] * w00 + p[s + 2] * w10 + p2[2] * w01 + p2[s + 2] * w11;
        }
      float k = 1.f / (ss * ss);
      o[0] = u8(R * k); o[1] = u8(G * k); o[2] = u8(B * k); o[3] = 255;
    }
  }
}

/* Rotates around the centre by a small angle (degrees), filling with white. */
API void rotate_small(const uint8_t *src, int w, int h, float deg, uint8_t *dst) {
  float c = cosf(deg * PI / 180), s = sinf(deg * PI / 180), cx = w * 0.5f, cy = h * 0.5f;
  for (int y = 0; y < h; y++)
    for (int x = 0; x < w; x++) {
      float fx = (x - cx) * c - (y - cy) * s + cx, fy = (x - cx) * s + (y - cy) * c + cy;
      uint8_t *o = dst + ((size_t)y * w + x) * 4;
      int ix = (int)floorf(fx), iy = (int)floorf(fy);
      if (ix < 0 || iy < 0 || ix >= w - 1 || iy >= h - 1) { o[0] = o[1] = o[2] = o[3] = 255; continue; }
      float tx = fx - ix, ty = fy - iy;
      const uint8_t *p = src + ((size_t)iy * w + ix) * 4, *q = p + w * 4;
      for (int k = 0; k < 3; k++) o[k] = u8((p[k] * (1 - tx) + p[k + 4] * tx) * (1 - ty) + (q[k] * (1 - tx) + q[k + 4] * tx) * ty);
      o[3] = 255;
    }
}

/* ------------------------------------------------------------------ */
/* Lighting correction and filters                                     */

/* Paper colour per tile: the bright end of the tile, then widened and smoothed
 * so that print, stamps and pictures do not pull it down. */
static float *paper_map(const uint8_t *px, int w, int h, int *gw, int *gh) {
  int cell = MAXI(8, MAXI(w, h) / 56), W = (w + cell - 1) / cell, H = (h + cell - 1) / cell;
  float *m = malloc(sizeof(float) * W * H * 3), *t = malloc(sizeof(float) * W * H * 3);
  int step = MAXI(1, cell / 12);
  for (int gy = 0; gy < H; gy++)
    for (int gx = 0; gx < W; gx++) {
      int hist[256] = {0}, cnt = 0, x1 = MINI(w, (gx + 1) * cell), y1 = MINI(h, (gy + 1) * cell);
      for (int y = gy * cell; y < y1; y += step)
        for (int x = gx * cell; x < x1; x += step) { hist[luma(px + ((size_t)y * w + x) * 4)]++; cnt++; }
      int acc = 0, v = 255;
      while (v > 0 && acc < cnt * 0.3f) acc += hist[v--];
      float s[3] = {0, 0, 0}, k = 0;
      for (int y = gy * cell; y < y1; y += step)
        for (int x = gx * cell; x < x1; x += step) {
          const uint8_t *p = px + ((size_t)y * w + x) * 4;
          if (luma(p) >= v) { s[0] += p[0]; s[1] += p[1]; s[2] += p[2]; k++; }
        }
      for (int c = 0; c < 3; c++) m[(gy * W + gx) * 3 + c] = k ? s[c] / k : 255;
    }
  for (int pass = 0; pass < 2; pass++) { /* widen by brightest neighbour */
    for (int y = 0; y < H; y++)
      for (int x = 0; x < W; x++) {
        int bi = y * W + x;
        float bl = -1;
        for (int j = MAXI(0, y - 1); j <= MINI(H - 1, y + 1); j++)
          for (int i = MAXI(0, x - 1); i <= MINI(W - 1, x + 1); i++) {
            float l = m[(j * W + i) * 3] + 2 * m[(j * W + i) * 3 + 1] + m[(j * W + i) * 3 + 2];
            if (l > bl) { bl = l; bi = j * W + i; }
          }
        for (int c = 0; c < 3; c++) t[(y * W + x) * 3 + c] = m[bi * 3 + c];
      }
    float *z = m; m = t; t = z;
  }
  for (int pass = 0; pass < 3; pass++) { /* smooth */
    for (int y = 0; y < H; y++)
      for (int x = 0; x < W; x++)
        for (int c = 0; c < 3; c++) {
          float s = 0; int k = 0;
          for (int j = MAXI(0, y - 1); j <= MINI(H - 1, y + 1); j++)
            for (int i = MAXI(0, x - 1); i <= MINI(W - 1, x + 1); i++) { s += m[(j * W + i) * 3 + c]; k++; }
          t[(y * W + x) * 3 + c] = s / k;
        }
    float *z = m; m = t; t = z;
  }
  float mx = 1;
  for (int i = 0; i < W * H; i++) mx = MAXI(mx, m[i * 3 + 1]);
  for (int i = 0; i < W * H * 3; i++) m[i] = MAXI(m[i], mx * 0.33f); /* keep real dark areas dark */
  free(t);
  *gw = W; *gh = H;
  return m;
}

static void flatten_light(uint8_t *px, int w, int h) {
  int W, H;
  float *m = paper_map(px, w, h, &W, &H);
  for (int y = 0; y < h; y++) {
    float fy = clampf((y + 0.5f) * H / h - 0.5f, 0, H - 1.f);
    int iy = MINI((int)fy, MAXI(H - 2, 0)), jy = MINI(iy + 1, H - 1);
    float ty = fy - iy;
    for (int x = 0; x < w; x++) {
      float fx = clampf((x + 0.5f) * W / w - 0.5f, 0, W - 1.f);
      int ix = MINI((int)fx, MAXI(W - 2, 0)), jx = MINI(ix + 1, W - 1);
      float tx = fx - ix;
      uint8_t *p = px + ((size_t)y * w + x) * 4;
      for (int c = 0; c < 3; c++) {
        float b = (m[(iy * W + ix) * 3 + c] * (1 - tx) + m[(iy * W + jx) * 3 + c] * tx) * (1 - ty) + (m[(jy * W + ix) * 3 + c] * (1 - tx) + m[(jy * W + jx) * 3 + c] * tx) * ty;
        p[c] = u8(p[c] * 250.f / (b + 1e-3f));
      }
    }
  }
  free(m);
}

/* Sauvola threshold with rolling column sums, so memory stays at O(width). */
static void binarize(uint8_t *px, int w, int h, float k) {
  int r = MAXI(7, MINI(w, h) / 45);
  uint8_t *g = malloc((size_t)w * h);
  for (size_t i = 0; i < (size_t)w * h; i++) g[i] = luma(px + i * 4);
  int32_t *cs = calloc(w, 4);
  double *cq = calloc(w, 8);
  for (int y = 0; y < MINI(r, h); y++)
    for (int x = 0; x < w; x++) { int v = g[(size_t)y * w + x]; cs[x] += v; cq[x] += v * v; }
  for (int y = 0; y < h; y++) {
    if (y + r < h) for (int x = 0; x < w; x++) { int v = g[(size_t)(y + r) * w + x]; cs[x] += v; cq[x] += v * v; }
    if (y - r - 1 >= 0) for (int x = 0; x < w; x++) { int v = g[(size_t)(y - r - 1) * w + x]; cs[x] -= v; cq[x] -= v * v; }
    int rows = MINI(y + r, h - 1) - MAXI(y - r, 0) + 1;
    double s = 0, q = 0;
    for (int x = 0; x < MINI(r, w); x++) { s += cs[x]; q += cq[x]; }
    for (int x = 0; x < w; x++) {
      if (x + r < w) { s += cs[x + r]; q += cq[x + r]; }
      if (x - r - 1 >= 0) { s -= cs[x - r - 1]; q -= cq[x - r - 1]; }
      double n = (double)rows * (MINI(x + r, w - 1) - MAXI(x - r, 0) + 1), mean = s / n, var = q / n - mean * mean;
      double t = mean * (1 + k * (sqrt(var > 0 ? var : 0) / 128 - 1));
      uint8_t v = g[(size_t)y * w + x] > t ? 255 : 0, *p = px + ((size_t)y * w + x) * 4;
      p[0] = p[1] = p[2] = v; p[3] = 255;
    }
  }
  free(cq); free(cs); free(g);
}

static void despeckle(uint8_t *px, int w, int h) {
  for (int y = 1; y < h - 1; y++)
    for (int x = 1; x < w - 1; x++) {
      uint8_t *p = px + ((size_t)y * w + x) * 4;
      if (p[0]) continue;
      int dark = 0;
      for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) if (!p[(j * w + i) * 4]) dark++;
      if (dark <= 2) p[0] = p[1] = p[2] = 255;
    }
}

/* mode: 0 original, 1 clean colour, 2 clean grey, 3 black and white, 4 plain grey, 5 invert
 * strength 0..100 (default 50), brightness/contrast -100..100, sharpen 0..100 */
API void enhance(uint8_t *px, int w, int h, int mode, int strength, int bright, int contrast, int sharpen) {
  size_t n = (size_t)w * h;
  if (mode >= 1 && mode <= 3) flatten_light(px, w, h);
  if (mode == 3) {
    binarize(px, w, h, 0.34f - strength * 0.0036f + (bright - contrast) * 0.001f);
    despeckle(px, w, h);
    return;
  }
  uint8_t lut[256];
  float bp = mode == 1 || mode == 2 ? strength * 0.9f : 0, wp = mode == 1 || mode == 2 ? 250.f - strength * 0.35f : 255.f;
  float cf = contrast >= 0 ? 1 + contrast * 0.02f : 1 + contrast * 0.008f;
  for (int i = 0; i < 256; i++) {
    float v = clampf((i - bp) / (wp - bp), 0, 1);
    if (mode == 1 || mode == 2) v = powf(v, 1.f + strength * 0.004f);
    v = (v - 0.5f) * cf + 0.5f + bright * 0.004f;
    lut[i] = u8(v * 255);
  }
  float sat = mode == 1 ? 1.f + strength * 0.006f : 1.f;
  for (size_t i = 0; i < n; i++) {
    uint8_t *p = px + i * 4;
    if (mode == 2 || mode == 4) p[0] = p[1] = p[2] = lut[luma(p)];
    else if (mode == 5) { p[0] = 255 - p[0]; p[1] = 255 - p[1]; p[2] = 255 - p[2]; }
    else if (mode == 1) {
      /* scale by the curve on luma, so ink keeps its hue instead of going black */
      int mx = MAXI(p[0], MAXI(p[1], p[2])), l = (luma(p) + mx + 1) >> 1;
      float nl = lut[l], f = l ? nl / l : 1;
      for (int c = 0; c < 3; c++) p[c] = u8(nl + (p[c] * f - nl) * sat);
    } else { p[0] = lut[p[0]]; p[1] = lut[p[1]]; p[2] = lut[p[2]]; }
    p[3] = 255;
  }
  if (sharpen > 0 && w > 2 && h > 2) {
    float a = sharpen * 0.012f;
    uint8_t *prev = malloc((size_t)w * 4), *cur = malloc((size_t)w * 4);
    memcpy(prev, px, (size_t)w * 4);
    for (int y = 1; y < h - 1; y++) {
      uint8_t *row = px + (size_t)y * w * 4;
      memcpy(cur, row, (size_t)w * 4);
      for (int x = 1; x < w - 1; x++)
        for (int c = 0; c < 3; c++) {
          int i = x * 4 + c;
          float m = (cur[i - 4] + cur[i + 4] + prev[i] + row[i + w * 4]) * 0.25f;
          row[i] = u8(cur[i] + (cur[i] - m) * a * 2);
        }
      uint8_t *t = prev; prev = cur; cur = t;
    }
    free(prev); free(cur);
  }
}

/* ------------------------------------------------------------------ */
/* Page analysis                                                       */

/* Text slope in degrees (positive = text runs downhill), by projection profiles. */
API float skew_angle(const uint8_t *rgba, int w, int h) {
  uint8_t *px = malloc((size_t)w * h * 4);
  memcpy(px, rgba, (size_t)w * h * 4);
  flatten_light(px, w, h);
  binarize(px, w, h, 0.2f);
  int *xs = malloc(sizeof(int) * w * h), n = 0;
  int mx = w / 25, my = h / 25;
  for (int y = my; y < h - my; y++)
    for (int x = mx; x < w - mx; x++)
      if (!px[((size_t)y * w + x) * 4]) xs[n++] = y * w + x;
  float best = 0, bs = -1, base = 0;
  int off = (int)(w * 0.3f) + 2, bins = h + 2 * off;
  int *hist = malloc(sizeof(int) * bins);
  if (n > 200)
    for (int pass = 0; pass < 2; pass++) {
      float c = best, lo = pass ? c - 0.5f : -15.f, hi = pass ? c + 0.5f : 15.f, st = pass ? 0.05f : 0.5f;
      for (float a = lo; a <= hi + 1e-3f; a += st) {
        float k = tanf(a * PI / 180), s = 0;
        memset(hist, 0, sizeof(int) * bins);
        for (int i = 0; i < n; i++) { int x = xs[i] % w, y = xs[i] / w; hist[clampi((int)(y - (x - w * 0.5f) * k + off), 0, bins - 1)]++; }
        for (int i = 1; i < bins; i++) { float d = hist[i] - hist[i - 1]; s += d * d; }
        if (fabsf(a) < 1e-3f && !pass) base = s;
        if (s > bs) { bs = s; best = a; }
      }
    }
  free(hist); free(xs); free(px);
  return bs > base * 1.08f ? best : 0;
}

/* out: x0,y0,x1,y1 of everything that is not background. Returns ink share in ppm. */
API int content_box(const uint8_t *px, int w, int h, int tol, int *out) {
  int hist[256] = {0}, bg = 255, x0 = w, y0 = h, x1 = 0, y1 = 0, ink = 0;
  for (int x = 0; x < w; x++) { hist[luma(px + x * 4)]++; hist[luma(px + ((size_t)(h - 1) * w + x) * 4)]++; }
  for (int y = 0; y < h; y++) { hist[luma(px + (size_t)y * w * 4)]++; hist[luma(px + ((size_t)y * w + w - 1) * 4)]++; }
  for (int i = 0; i < 256; i++) if (hist[i] > hist[bg]) bg = i;
  for (int y = 0; y < h; y++)
    for (int x = 0; x < w; x++)
      if (abs(luma(px + ((size_t)y * w + x) * 4) - bg) > tol) {
        ink++;
        if (x < x0) x0 = x; if (x > x1) x1 = x;
        if (y < y0) y0 = y; if (y > y1) y1 = y;
      }
  if (!ink) { x0 = y0 = 0; x1 = w - 1; y1 = h - 1; }
  out[0] = x0; out[1] = y0; out[2] = x1 + 1; out[3] = y1 + 1;
  return (int)((double)ink * 1e6 / ((double)w * h));
}

/* Packs a black/white RGBA image to 1 bit per pixel, white = 1. */
API void pack_bits(const uint8_t *px, int w, int h, uint8_t *out) {
  int st = (w + 7) / 8;
  memset(out, 0, (size_t)st * h);
  for (int y = 0; y < h; y++)
    for (int x = 0; x < w; x++)
      if (px[((size_t)y * w + x) * 4] > 127) out[(size_t)y * st + (x >> 3)] |= 0x80 >> (x & 7);
}
