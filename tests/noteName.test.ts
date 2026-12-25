import { execSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { noteName, SHORT } from '../src/ui/noteName';

const code = execSync('cat $(git ls-files -co --exclude-standard src/engine)', { encoding: 'utf8', maxBuffer: 1e8 });

describe('короткие имена предупреждений', () => {
  it('каждый полный заголовок ещё есть в расчётах', () => {
    // Заголовок изменили: поправьте его и в src/ui/noteName.ts, иначе в строке встанет длинный
    expect(SHORT.map(([full]) => full).filter((t) => !code.includes(`'${t}'`))).toEqual([]);
  });

  it('короткое имя короче полного и помещается на телефоне', () => {
    expect(SHORT.filter(([full, short]) => short.length >= full.length || short.length > 30)).toEqual([]);
  });

  it('год остаётся в имени, незнакомый заголовок не меняется', () => {
    expect(noteName('2024 год предварительный')).toBe('2024 предварительно');
    expect(noteName('Торговля видна только со стороны партнёров')).toBe('Данные партнёров');
    expect(noteName('Итог неполный')).toBe('Итог неполный');
  });
});
