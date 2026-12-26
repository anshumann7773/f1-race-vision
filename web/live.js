// Winning chances from the running order alone, as in race/live.py. The weights were learned there.
export function orderChances({ mean, scale, weights }, before, lap, total) {
  const left = (total - lap) / total;
  const strength = before.map((chance, k) => {
    const facts = [Math.log(Math.max(1e-5, Math.min(1, chance))), Math.log(k + 1), k === 0 ? 1 : 0];
    return facts
      .flatMap((f) => [f, f * left, f * left * left])
      .reduce((sum, x, i) => sum + ((x - mean[i]) / scale[i]) * weights[i], 0);
  });
  const top = Math.max(...strength),
    e = strength.map((s) => Math.exp(s - top)),
    sum = e.reduce((a, b) => a + b);
  return e.map((v) => v / sum);
}
