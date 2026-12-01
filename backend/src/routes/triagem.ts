import { Request, Router } from 'express';
import { z } from 'zod';
import { autenticar, exigirPerfil } from '../auth';
import { query } from '../db';
import { HttpError } from '../errors';

export const triagemRouter = Router();
triagemRouter.use(autenticar, exigirPerfil('OPERADOR'));

const SELECT_ITEM_OPERADOR = `
  SELECT i.id, i.categoria, i.descricao, i.quantidade,
         i.estado_conservacao AS "estadoConservacao",
         i.data_validade::text AS "dataValidade",
         (i.foto_arquivo IS NOT NULL) AS "temFoto",
         i.status, i.motivo_recusa AS "motivoRecusa",
         i.criado_em AS "criadoEm", i.avaliado_em AS "avaliadoEm",
         c.id AS "campanhaId", c.nome AS "campanhaNome",
         c.local_coleta AS "localColeta", c.horario_coleta AS "horarioColeta",
         c.instrucoes_entrega AS "instrucoesEntrega",
         p.nome AS "parceiroNome",
         u.nome AS "doadorNome"
    FROM item_doacao i
    JOIN campanha c ON c.id = i.campanha_id
    JOIN usuario u ON u.id = i.doador_id
    LEFT JOIN parceiro p ON p.id = i.parceiro_id`;

const filtroSchema = z.object({
  campanhaId: z.coerce.number().int().positive().optional(),
  status: z.enum(['PENDENTE', 'APROVADO', 'RECUSADO', 'ENCAMINHADO', 'RECEBIDO']).optional(),
  categoria: z.enum(['ROUPAS', 'ELETRONICOS', 'ALIMENTOS']).optional(),
  estado: z.enum(['NOVO', 'BOM', 'USADO', 'DEFEITUOSO']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

// GET /api/v1/itens — ramo do OPERADOR: listagem paginada com filtros (RF04, US03, US04)
triagemRouter.get('/', async (req, res) => {
  const inicio = performance.now();
  const { campanhaId, status, categoria, estado, page, pageSize } = filtroSchema.parse(req.query);

  const condicoes: string[] = [];
  const params: unknown[] = [];

  if (campanhaId !== undefined) {
    params.push(campanhaId);
    condicoes.push(`i.campanha_id = $${params.length}`);
  }
  if (status !== undefined) {
    params.push(status);
    condicoes.push(`i.status = $${params.length}`);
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
  const offset = (page - 1) * pageSize;

  const [totalRes, itensRes] = await Promise.all([
    query(`SELECT count(*)::int AS total FROM item_doacao i ${where}`, params),
    query(
      `${SELECT_ITEM_OPERADOR}
       ${where}
       ORDER BY (i.status = 'PENDENTE') DESC, i.id DESC
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, pageSize, offset],
    ),
  ]);

  res.setHeader('X-Response-Time', `${(performance.now() - inicio).toFixed(1)}ms`);
  res.json({ data: itensRes.rows, page, pageSize, total: totalRes.rows[0].total });
});

const statusSchema = z
  .object({
    status: z.enum(['APROVADO', 'RECUSADO', 'ENCAMINHADO', 'RECEBIDO']),
    motivoRecusa: z.string().trim().max(500).optional(),
    parceiroId: z.number().int().positive().optional(),
  })
  .superRefine((d, ctx) => {
    if (d.status === 'ENCAMINHADO' && !d.parceiroId) {
      ctx.addIssue({
        code: 'custom',
        path: ['parceiroId'],
        message: 'Selecione o parceiro para encaminhar o item.',
      });
    }
  });

const idDe = (req: Request): number => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) throw new HttpError(404, 'NAO_ENCONTRADO', 'Item não encontrado.');
  return id;
};

// PATCH /api/v1/itens/:id/status — triagem virtual do operador (RF05, US03)
triagemRouter.patch('/:id/status', async (req, res) => {
  const id = idDe(req);
  const d = statusSchema.parse(req.body);

  const existente = await query('SELECT id, status FROM item_doacao WHERE id = $1', [id]);
  if (!existente.rowCount) throw new HttpError(404, 'NAO_ENCONTRADO', 'Item não encontrado.');

  if (d.status === 'ENCAMINHADO') {
    const parceiro = await query('SELECT 1 FROM parceiro WHERE id = $1', [d.parceiroId]);
    if (!parceiro.rowCount) throw new HttpError(400, 'PARCEIRO_INEXISTENTE', 'Parceiro não encontrado.');
  }

  if (d.status === 'RECEBIDO') {
    const { rowCount } = await query(
      `UPDATE item_doacao
          SET status = 'RECEBIDO',
              atualizado_em = now()
        WHERE id = $1 AND status IN ('APROVADO', 'ENCAMINHADO')`,
      [id],
    );
    if (!rowCount) {
      throw new HttpError(
        409,
        'TRANSICAO_INVALIDA',
        'Apenas itens aprovados ou encaminhados podem ser marcados como recebidos.',
      );
    }
  } else {
    const motivo = d.status === 'RECUSADO' ? (d.motivoRecusa || null) : null;
    const parceiroId = d.status === 'ENCAMINHADO' ? d.parceiroId! : null;

    const { rowCount } = await query(
      `UPDATE item_doacao
          SET status = $1,
              motivo_recusa = $2,
              parceiro_id = $3,
              avaliado_em = now(),
              atualizado_em = now()
        WHERE id = $4 AND status = 'PENDENTE'`,
      [d.status, motivo, parceiroId, id],
    );
    if (!rowCount) {
      throw new HttpError(
        409,
        'TRANSICAO_INVALIDA',
        'Este item já foi avaliado por outro operador ou não está mais pendente.',
      );
    }
  }

  const { rows } = await query(`${SELECT_ITEM_OPERADOR} WHERE i.id = $1`, [id]);
  res.json(rows[0]);
});