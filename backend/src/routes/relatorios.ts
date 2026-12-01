import { Router } from 'express';
import { z } from 'zod';
import { autenticar, exigirPerfil } from '../auth';
import { query } from '../db';

export const relatoriosRouter = Router();
relatoriosRouter.use(autenticar, exigirPerfil('OPERADOR'));

const relatorioSchema = z.object({
  formato: z.enum(['json', 'csv']).default('json'),
  campanhaId: z.coerce.number().int().positive().optional(),
  status: z.enum(['PENDENTE', 'APROVADO', 'RECUSADO', 'ENCAMINHADO', 'RECEBIDO', 'PREVISTO', 'TODOS']).default('PREVISTO'),
  categoria: z.enum(['ROUPAS', 'ELETRONICOS', 'ALIMENTOS']).optional(),
  estado: z.enum(['NOVO', 'BOM', 'USADO', 'DEFEITUOSO']).optional(),
});

function escaparCsv(valor: unknown): string {
  let texto = valor === null || valor === undefined ? '' : String(valor);
  if (/^[=+\-@]/.test(texto)) texto = `'${texto}`;
  if (/[";\r\n]/.test(texto)) return `"${texto.replace(/"/g, '""')}"`;
  return texto;
}

// GET /api/v1/relatorios/inventario — relatório de inventário previsto e exportação filtrada (RF07, US04)
relatoriosRouter.get('/inventario', async (req, res) => {
  const { formato, campanhaId, status, categoria, estado } = relatorioSchema.parse(req.query);

  const condicoes: string[] = [];
  const params: unknown[] = [];

  if (status === 'PREVISTO') {
    condicoes.push(`i.status IN ('APROVADO', 'ENCAMINHADO')`);
  } else if (status !== 'TODOS') {
    params.push(status);
    condicoes.push(`i.status = $${params.length}`);
  }

  if (campanhaId !== undefined) {
    params.push(campanhaId);
    condicoes.push(`i.campanha_id = $${params.length}`);
  }
  if (categoria !== undefined) {
    params.push(categoria);
    condicoes.push(`i.categoria = $${params.length}`);
  }
  if (estado !== undefined) {
    params.push(estado);
    condicoes.push(`i.estado_conservacao = $${params.length}`);
  }

  const where = condicoes.length > 0 ? `WHERE ${condicoes.join(' AND ')}` : '';

  // Não inclui dados pessoais do doador (LGPD / regra do projeto)
  const { rows } = await query(
    `SELECT i.id,
            c.nome AS "campanhaNome",
            i.categoria,
            i.descricao,
            i.quantidade,
            i.estado_conservacao AS "estadoConservacao",
            i.data_validade::text AS "dataValidade",
            i.status,
            p.nome AS "parceiroNome",
            i.criado_em AS "criadoEm",
            i.avaliado_em AS "avaliadoEm"
       FROM item_doacao i
       JOIN campanha c ON c.id = i.campanha_id
       LEFT JOIN parceiro p ON p.id = i.parceiro_id
       ${where}
       ORDER BY c.nome ASC, i.categoria ASC, i.id DESC`,
    params,
  );

  if (formato === 'csv') {
    const cabecalho = [
      'ID',
      'Campanha',
      'Categoria',
      'Descricao',
      'Quantidade',
      'Estado',
      'Validade',
      'Status',
      'Parceiro',
      'CriadoEm',
      'AvaliadoEm',
    ].join(';');

    const linhas = rows.map((r) =>
      [
        r.id,
        r.campanhaNome,
        r.categoria,
        r.descricao,
        r.quantidade,
        r.estadoConservacao,
        r.dataValidade ?? '',
        r.status,
        r.parceiroNome ?? '',
        r.criadoEm ? new Date(r.criadoEm).toISOString() : '',
        r.avaliadoEm ? new Date(r.avaliadoEm).toISOString() : '',
      ]
        .map(escaparCsv)
        .join(';'),
    );

    const csv = '\uFEFF' + [cabecalho, ...linhas].join('\r\n');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="inventario.csv"');
    return res.send(csv);
  }

  const porCategoria: Record<string, { registros: number; unidades: number }> = {};
  let totalUnidades = 0;

  for (const r of rows) {
    const qtd = Number(r.quantidade) || 0;
    totalUnidades += qtd;
    if (!porCategoria[r.categoria]) porCategoria[r.categoria] = { registros: 0, unidades: 0 };
    porCategoria[r.categoria].registros += 1;
    porCategoria[r.categoria].unidades += qtd;
  }

  return res.json({
    geradoEm: new Date().toISOString(),
    resumo: {
      totalRegistros: rows.length,
      totalUnidades,
      porCategoria,
    },
    itens: rows,
  });
});