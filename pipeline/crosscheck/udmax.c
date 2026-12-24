// Критические значения UDmax (Бай и Перрон) для src/engine/stats/breaks.ts: имитация случайных блужданий.
//   gcc -O3 -march=native -ffast-math -fopenmp -o /tmp/udmax pipeline/crosscheck/udmax.c -lm && /tmp/udmax 200000
// 1000 шагов, в каждом отрезке не меньше 15% ряда, до пяти разрывов, как в таблицах авторов 2003 года.
// Печатает для q = 1..10 меняющихся коэффициентов границы 10, 5 и 1% для supF(1)..supF(5) и UDmax (в шкале q·F).
#include <math.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

enum { N = 1000, H = 150, M = 5, Q = 10 };

static uint64_t mix(uint64_t *s) {
  uint64_t z = (*s += 0x9e3779b97f4a7c15ull);
  z = (z ^ (z >> 30)) * 0xbf58476d1ce4e5b9ull;
  z = (z ^ (z >> 27)) * 0x94d049bb133111ebull;
  return z ^ (z >> 31);
}
static double uniform(uint64_t *s) { return ((mix(s) >> 11) + 0.5) / 9007199254740992.0; }
static int up(const void *a, const void *b) { return (*(float *)a > *(float *)b) - (*(float *)a < *(float *)b); }

int main(int argc, char **argv) {
  int R = argc > 1 ? atoi(argv[1]) : 20000;
  float *out = malloc(sizeof(float) * R * Q * (M + 1));
  float inv[N + 1];
  for (int i = 1; i <= N; i++) inv[i] = 1.0f / i;
#pragma omp parallel
  {
    float *C = malloc(sizeof(float) * (N + 1) * (N + 1)), *best = malloc(sizeof(float) * (M + 1) * (N + 1));
#pragma omp for schedule(dynamic, 64)
    for (int r = 0; r < R; r++) {
      uint64_t seed = 20261224ull * 1000003ull + r;
      memset(C, 0, sizeof(float) * (N + 1) * (N + 1));
      for (int q = 0; q < Q; q++) {
        float w[N + 1];
        double sum = w[0] = 0;
        for (int t = 1; t <= N; t++) w[t] = sum += sqrt(-2 * log(uniform(&seed))) * cos(2 * M_PI * uniform(&seed));
        // C[j][i]: квадрат прироста блуждания от i до j, накопленный по измерениям
        for (int j = H; j <= N; j++)
          for (int i = 0; i <= j - H; i++) C[j * (N + 1) + i] += (w[j] - w[i]) * (w[j] - w[i]);
        for (int j = H; j <= N; j++) best[j] = C[j * (N + 1)] * inv[j];
        float ud = 0, *o = out + ((size_t)r * Q + q) * (M + 1);
        for (int m = 1; m <= M; m++) {
          float *a = best + (m - 1) * (N + 1), *b = best + m * (N + 1);
          for (int j = m == M ? N : (m + 1) * H; j <= N; j++) {
            float *c = C + j * (N + 1), top = -1;
            for (int i = m * H; i <= j - H; i++) {
              float v = a[i] + c[i] * inv[j - i];
              if (v > top) top = v;
            }
            b[j] = top;
          }
          o[m - 1] = (b[N] - best[N]) / m;
          if (o[m - 1] > ud) ud = o[m - 1];
        }
        o[M] = ud;
      }
    }
  }
  float *v = malloc(sizeof(float) * R);
  double level[] = {0.10, 0.05, 0.01};
  for (int q = 0; q < Q; q++)
    for (int l = 0; l < 3; l++) {
      printf("q=%d %2.0f%%:", q + 1, 100 * level[l]);
      for (int m = 0; m <= M; m++) {
        for (int r = 0; r < R; r++) v[r] = out[((size_t)r * Q + q) * (M + 1) + m];
        qsort(v, R, sizeof(float), up);
        printf(m == M ? "  UDmax %.2f\n" : " %.2f", v[(int)(R * (1 - level[l]))]);
      }
    }
}
