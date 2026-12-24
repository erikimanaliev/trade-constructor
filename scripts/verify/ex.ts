import { writeFileSync } from 'node:fs';
import { EXAMPLES } from '../../src/presets/formulas';
writeFileSync(process.argv[2], JSON.stringify(EXAMPLES.map(e => ({ key: e.id, recipe: e.recipe }))));
