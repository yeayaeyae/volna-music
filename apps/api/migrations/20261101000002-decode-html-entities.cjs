'use strict';

// Данные: декодирует HTML-сущности (&amp; &quot; &#39; ...) в уже сохранённых названиях
// (импорт Jamendo приносил их в имена артистов, альбомов и треков). Откат не нужен.
const NAMED = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ' };

function decode(value) {
  let out = value;
  for (let i = 0; i < 2 && out.includes('&'); i++) {
    const next = out.replace(
      /&(?:#(\d{1,7})|#[xX]([0-9a-fA-F]{1,6})|([a-zA-Z]{2,8}));/g,
      (m, dec, hex, name) => {
        if (name) return NAMED[name.toLowerCase()] ?? m;
        const code = dec ? Number(dec) : parseInt(hex, 16);
        return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m;
      },
    );
    if (next === out) break;
    out = next;
  }
  return out;
}

const TARGETS = [
  ['artists', 'name'],
  ['albums', 'title'],
  ['tracks', 'title'],
  ['tracks', 'attribution'],
];

module.exports = {
  async up(queryInterface) {
    const sequelize = queryInterface.sequelize;
    for (const [table, column] of TARGETS) {
      const [rows] = await sequelize.query(
        `SELECT id, ${column} AS value FROM ${table} WHERE ${column} ~ '&(#[0-9xX]+|[a-zA-Z]+);'`,
      );
      for (const row of rows) {
        const value = decode(row.value);
        if (value === row.value) continue;
        await sequelize.query(`UPDATE ${table} SET ${column} = :value WHERE id = :id`, {
          replacements: { value, id: row.id },
        });
      }
    }
  },

  async down() {
    // необратимо и не нужно
  },
};
