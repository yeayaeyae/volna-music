/** Пустое небо: декоративные звёзды и подсказка. */
const DOTS = Array.from({ length: 40 }, (_, i) => ({
  left: `${(i * 37) % 100}%`,
  top: `${(i * 61 + 13) % 100}%`,
  size: 1 + (i % 3),
  delay: `${(i % 7) * 0.4}s`,
}));

export function GalaxyEmpty() {
  return (
    <section className="galaxy-empty" aria-labelledby="galaxy-empty-title">
      <div className="galaxy-empty__sky" aria-hidden="true">
        {DOTS.map((d, i) => (
          <span
            key={i}
            className="galaxy-empty__dot"
            style={{
              left: d.left,
              top: d.top,
              width: d.size,
              height: d.size,
              animationDelay: d.delay,
            }}
          />
        ))}
      </div>
      <h2 id="galaxy-empty-title">Здесь пока тёмное небо</h2>
      <p>Лайкайте и слушайте — здесь зажгутся звёзды.</p>
    </section>
  );
}
