/** Aberto no lugar do núcleo quando o ensaio mexe nele por fora: acerta o que foi pedido, e chama o de verdade. */
const relogio = Number(process.env.LAB_RELOGIO ?? 0);
if (relogio !== 0) require('./relogio.cjs')(relogio);
if (process.env.LAB_RASTRO === '1') require('./rastro.cjs');

process.argv[1] = process.env.LAB_NUCLEO;
require(process.env.LAB_NUCLEO);
