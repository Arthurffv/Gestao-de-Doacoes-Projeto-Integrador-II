import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, apiBlob } from '../../api';
import FotoItem from '../../components/FotoItem';
import StatusChip from '../../components/StatusChip';
import { ROTULO_CATEGORIA, ROTULO_ESTADO, ROTULO_STATUS, formatarData } from '../../labels';
import type {
  Campanha,
  Categoria,
  EstadoConservacao,
  Item,
  Pagina,
  Parceiro,
  RelatorioInventario,
  StatusItem,
} from '../../types';

const POR_PAGINA = 15;
const CATEGORIAS = Object.keys(ROTULO_CATEGORIA) as Categoria[];
const ESTADOS = Object.keys(ROTULO_ESTADO) as EstadoConservacao[];
const STATUS_LISTA = Object.keys(ROTULO_STATUS) as StatusItem[];

const MOTIVOS_RECUSA = [
  'Não arrecadamos este tipo de material nesta campanha',
  'Item danificado ou sem condições de uso',
  'Alimento com validade vencida ou muito próxima',
  'Demanda para este item já foi atendida nesta campanha',
];

type AcaoAberta =
  | { itemId: number; tipo: 'RECUSAR' }
  | { itemId: number; tipo: 'ENCAMINHAR' }
  | null;

export default function Painel() {
  const [campanhas, setCampanhas] = useState<Campanha[]>([]);
  const [parceiros, setParceiros] = useState<Parceiro[]>([]);

  // Filtros
  const [campanhaId, setCampanhaId] = useState('');
  const [status, setStatus] = useState<StatusItem | ''>('PENDENTE');
  const [categoria, setCategoria] = useState<Categoria | ''>('');
  const [estado, setEstado] = useState<EstadoConservacao | ''>('');
  const [pagina, setPagina] = useState(1);

  // Listagem
  const [dados, setDados] = useState<Pagina<Item> | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState('');
  const [aviso, setAviso] = useState('');

  // Ações de triagem por item
  const [acao, setAcao] = useState<AcaoAberta>(null);
  const [motivoSelecionado, setMotivoSelecionado] = useState(MOTIVOS_RECUSA[0]);
  const [motivoCustom, setMotivoCustom] = useState('');
  const [parceiroId, setParceiroId] = useState('');
  const [processandoId, setProcessandoId] = useState<number | null>(null);

  // Relatório de inventário previsto (RF07)
  const [mostrarInventario, setMostrarInventario] = useState(false);
  const [inventario, setInventario] = useState<RelatorioInventario | null>(null);
  const [carregandoInventario, setCarregandoInventario] = useState(false);
  const [exportando, setExportando] = useState(false);

  useEffect(() => {
    Promise.all([api<Campanha[]>('/campanhas'), api<Parceiro[]>('/parceiros')])
      .then(([listaCampanhas, listaParceiros]) => {
        setCampanhas(listaCampanhas);
        setParceiros(listaParceiros);
        if (listaParceiros.length > 0) setParceiroId(String(listaParceiros[0].id));
      })
      .catch(() => {});
  }, []);

  const montarQuery = useCallback(
    (incluirPaginacao: boolean) => {
      const params = new URLSearchParams();
      if (campanhaId) params.set('campanhaId', campanhaId);
      if (status) params.set('status', status);
      if (categoria) params.set('categoria', categoria);
      if (estado) params.set('estado', estado);
      if (incluirPaginacao) {
        params.set('page', String(pagina));
        params.set('pageSize', String(POR_PAGINA));
      }
      return params;
    },
    [campanhaId, status, categoria, estado, pagina],
  );

  const carregarItens = useCallback(async () => {
    setCarregando(true);
    setErro('');
    try {
      const qs = montarQuery(true).toString();
      setDados(await api<Pagina<Item>>(`/itens?${qs}`));
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não foi possível carregar os itens.');
    } finally {
      setCarregando(false);
    }
  }, [montarQuery]);

  useEffect(() => {
    void carregarItens();
  }, [carregarItens]);

  const carregarInventario = useCallback(async () => {
    setCarregandoInventario(true);
    try {
      const qs = campanhaId ? `&campanhaId=${campanhaId}` : '';
      setInventario(await api<RelatorioInventario>(`/relatorios/inventario?formato=json&status=PREVISTO${qs}`));
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não foi possível gerar o inventário previsto.');
    } finally {
      setCarregandoInventario(false);
    }
  }, [campanhaId]);

  async function alternarInventario() {
    const proximo = !mostrarInventario;
    setMostrarInventario(proximo);
    if (proximo) await carregarInventario();
  }

  async function atualizarStatus(
    itemId: number,
    novoStatus: Exclude<StatusItem, 'PENDENTE'>,
    extras: { motivoRecusa?: string; parceiroId?: number } = {},
  ) {
    setErro('');
    setAviso('');
    setProcessandoId(itemId);
    try {
      await api(`/itens/${itemId}/status`, {
        method: 'PATCH',
        body: { status: novoStatus, ...extras },
      });
      setAcao(null);
      setMotivoCustom('');
      setAviso(`Item #${itemId} atualizado para "${ROTULO_STATUS[novoStatus]}".`);
      await carregarItens();
      if (mostrarInventario) await carregarInventario();
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não foi possível atualizar o status.');
      await carregarItens();
    } finally {
      setProcessandoId(null);
    }
  }

  function abrirRecusa(itemId: number) {
    setAcao({ itemId, tipo: 'RECUSAR' });
    setMotivoSelecionado(MOTIVOS_RECUSA[0]);
    setMotivoCustom('');
  }

  function abrirEncaminhamento(itemId: number) {
    setAcao({ itemId, tipo: 'ENCAMINHAR' });
    if (!parceiroId && parceiros.length > 0) setParceiroId(String(parceiros[0].id));
  }

  async function confirmarRecusa(itemId: number) {
    const motivoFinal =
      motivoSelecionado === 'OUTRO'
        ? motivoCustom.trim()
        : motivoSelecionado === 'SEM_MOTIVO'
          ? ''
          : motivoSelecionado;
    await atualizarStatus(itemId, 'RECUSADO', motivoFinal ? { motivoRecusa: motivoFinal } : {});
  }

  async function confirmarEncaminhamento(itemId: number) {
    const idParceiro = Number(parceiroId);
    if (!idParceiro) return setErro('Selecione um parceiro para encaminhar.');
    await atualizarStatus(itemId, 'ENCAMINHADO', { parceiroId: idParceiro });
  }

  async function exportarCsv(modo: 'FILTRO' | 'PREVISTO') {
    setExportando(true);
    setErro('');
    try {
      const params = modo === 'PREVISTO' ? new URLSearchParams() : montarQuery(false);
      params.set('formato', 'csv');
      if (modo === 'PREVISTO') {
        if (campanhaId) params.set('campanhaId', campanhaId);
        params.set('status', 'PREVISTO');
      } else if (!status) {
        params.set('status', 'TODOS');
      }

      const blob = await apiBlob(`/relatorios/inventario?${params.toString()}`);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = modo === 'PREVISTO' ? 'inventario-previsto.csv' : 'inventario-filtrado.csv';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não foi possível exportar o CSV.');
    } finally {
      setExportando(false);
    }
  }

  function aplicarFiltroHardwareDefeituoso() {
    setCategoria('ELETRONICOS');
    setEstado('DEFEITUOSO');
    setStatus('');
    setPagina(1);
  }

  function limparFiltros() {
    setCampanhaId('');
    setStatus('PENDENTE');
    setCategoria('');
    setEstado('');
    setPagina(1);
  }

  const totalPaginas = dados ? Math.max(1, Math.ceil(dados.total / dados.pageSize)) : 1;

  return (
    <>
      <h1>Painel de triagem</h1>

      <section className="cartao form" aria-label="Filtros e relatórios">
        <div className="filtros-grade">
          <label className="campo">
            <span>Campanha</span>
            <select
              value={campanhaId}
              onChange={(e) => {
                setCampanhaId(e.target.value);
                setPagina(1);
              }}
            >
              <option value="">Todas</option>
              {campanhas.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.nome}
                </option>
              ))}
            </select>
          </label>

          <label className="campo">
            <span>Status</span>
            <select
              value={status}
              onChange={(e) => {
                setStatus(e.target.value as StatusItem | '');
                setPagina(1);
              }}
            >
              <option value="">Todos</option>
              {STATUS_LISTA.map((s) => (
                <option key={s} value={s}>
                  {ROTULO_STATUS[s]}
                </option>
              ))}
            </select>
          </label>

          <label className="campo">
            <span>Categoria</span>
            <select
              value={categoria}
              onChange={(e) => {
                setCategoria(e.target.value as Categoria | '');
                setPagina(1);
              }}
            >
              <option value="">Todas</option>
              {CATEGORIAS.map((c) => (
                <option key={c} value={c}>
                  {ROTULO_CATEGORIA[c]}
                </option>
              ))}
            </select>
          </label>

          <label className="campo">
            <span>Estado</span>
            <select
              value={estado}
              onChange={(e) => {
                setEstado(e.target.value as EstadoConservacao | '');
                setPagina(1);
              }}
            >
              <option value="">Todos</option>
              {ESTADOS.map((s) => (
                <option key={s} value={s}>
                  {ROTULO_ESTADO[s]}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="linha-botoes">
          <button type="button" className="btn" onClick={aplicarFiltroHardwareDefeituoso}>
            Eletrônicos com defeito
          </button>
          <button type="button" className="btn" onClick={limparFiltros}>
            Limpar filtros
          </button>
          <button type="button" className="btn" onClick={alternarInventario}>
            {mostrarInventario ? 'Ocultar inventário previsto' : 'Ver inventário previsto'}
          </button>
          <button type="button" className="btn" disabled={exportando} onClick={() => exportarCsv('FILTRO')}>
            Exportar CSV (filtro)
          </button>
          <button type="button" className="btn" disabled={exportando} onClick={() => exportarCsv('PREVISTO')}>
            Exportar inventário previsto
          </button>
        </div>
      </section>

      {mostrarInventario && (
        <section className="cartao bloco-inventario" aria-label="Inventário previsto">
          <h2>Inventário previsto (aprovados e encaminhados aguardando entrega)</h2>
          {carregandoInventario && <p className="carregando">Gerando resumo...</p>}
          {!carregandoInventario && inventario && (
            <>
              <p>
                <strong>{inventario.resumo.totalRegistros}</strong> item(ns) cadastrado(s) ·{' '}
                <strong>{inventario.resumo.totalUnidades}</strong> unidade(s) prevista(s)
              </p>
              {Object.keys(inventario.resumo.porCategoria).length > 0 && (
                <ul className="resumo-categorias">
                  {Object.entries(inventario.resumo.porCategoria).map(([cat, info]) => (
                    <li key={cat}>
                      {ROTULO_CATEGORIA[cat as Categoria] ?? cat}: {info.registros} registro(s) ({info.unidades} un.)
                    </li>
                  ))}
                </ul>
              )}
              {inventario.itens.length === 0 ? (
                <p className="suave">Nenhum item previsto aguardando recebimento físico.</p>
              ) : (
                <div className="tabela-scroll">
                  <table className="tabela">
                    <thead>
                      <tr>
                        <th>Item</th>
                        <th>Qtd</th>
                        <th>Categoria</th>
                        <th>Estado</th>
                        <th>Campanha</th>
                        <th>Destino</th>
                      </tr>
                    </thead>
                    <tbody>
                      {inventario.itens.map((it) => (
                        <tr key={it.id}>
                          <td>{it.descricao}</td>
                          <td>{it.quantidade}</td>
                          <td>{ROTULO_CATEGORIA[it.categoria]}</td>
                          <td>{ROTULO_ESTADO[it.estadoConservacao]}</td>
                          <td>{it.campanhaNome}</td>
                          <td>{it.parceiroNome ?? 'Campanha local'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </section>
      )}

      {erro && <p className="alerta alerta-erro bloco-topo" role="alert">{erro}</p>}
      {aviso && <p className="alerta alerta-ok bloco-topo" role="status">{aviso}</p>}

      <h2>Itens {dados ? `(${dados.total})` : ''}</h2>
      {carregando && <p className="carregando">Carregando...</p>}
      {!carregando && dados && dados.total === 0 && (
        <p className="suave">Nenhum item encontrado com os filtros selecionados.</p>
      )}

      <div className="lista">
        {dados?.data.map((item) => {
          const emProcessamento = processandoId === item.id;
          const recusandoEste = acao?.itemId === item.id && acao.tipo === 'RECUSAR';
          const encaminhandoEste = acao?.itemId === item.id && acao.tipo === 'ENCAMINHAR';

          return (
            <article key={item.id} className="cartao">
              <div className="cartao-topo">
                <strong>
                  #{item.id} · {item.quantidade} × {item.descricao}
                </strong>
                <StatusChip status={item.status} />
              </div>

              <p className="suave">
                {ROTULO_CATEGORIA[item.categoria]} · {ROTULO_ESTADO[item.estadoConservacao]}
                {item.dataValidade ? ` · validade ${formatarData(item.dataValidade)}` : ''} · {item.campanhaNome}
              </p>
              <p className="suave">
                Doador: {item.doadorNome ?? 'Não informado'} · Cadastrado em {formatarData(item.criadoEm)}
              </p>

              {item.temFoto && <FotoItem itemId={item.id} />}

              {item.status === 'RECUSADO' && item.motivoRecusa && (
                <p className="nota">Motivo da recusa: {item.motivoRecusa}</p>
              )}
              {item.status === 'ENCAMINHADO' && item.parceiroNome && (
                <p className="nota">Encaminhado para: {item.parceiroNome}</p>
              )}

              {item.status === 'PENDENTE' && (
                <div className="linha-botoes">
                  <button
                    type="button"
                    className="btn btn-aprovar"
                    disabled={emProcessamento}
                    onClick={() => atualizarStatus(item.id, 'APROVADO')}
                  >
                    Aprovar
                  </button>
                  <button
                    type="button"
                    className="btn btn-recusar"
                    disabled={emProcessamento}
                    onClick={() => abrirRecusa(item.id)}
                  >
                    Recusar
                  </button>
                  <button
                    type="button"
                    className="btn"
                    disabled={emProcessamento}
                    onClick={() => abrirEncaminhamento(item.id)}
                  >
                    Encaminhar
                  </button>
                </div>
              )}

              {(item.status === 'APROVADO' || item.status === 'ENCAMINHADO') && (
                <div className="linha-botoes">
                  <button
                    type="button"
                    className="btn btn-aprovar"
                    disabled={emProcessamento}
                    onClick={() => atualizarStatus(item.id, 'RECEBIDO')}
                  >
                    Marcar como recebido
                  </button>
                </div>
              )}

              {recusandoEste && (
                <div className="acao-inline">
                  <label className="campo">
                    <span>Motivo da recusa (opcional)</span>
                    <select value={motivoSelecionado} onChange={(e) => setMotivoSelecionado(e.target.value)}>
                      {MOTIVOS_RECUSA.map((m) => (
                        <option key={m} value={m}>
                          {m}
                        </option>
                      ))}
                      <option value="OUTRO">Outro motivo (digitar)</option>
                      <option value="SEM_MOTIVO">Não informar motivo</option>
                    </select>
                  </label>
                  {motivoSelecionado === 'OUTRO' && (
                    <label className="campo">
                      <span>Descreva o motivo</span>
                      <input
                        value={motivoCustom}
                        onChange={(e) => setMotivoCustom(e.target.value)}
                        maxLength={500}
                        placeholder="Ex.: fora do padrão da campanha"
                      />
                    </label>
                  )}
                  <div className="linha-botoes">
                    <button
                      type="button"
                      className="btn btn-recusar"
                      disabled={emProcessamento}
                      onClick={() => confirmarRecusa(item.id)}
                    >
                      Confirmar recusa
                    </button>
                    <button type="button" className="btn" onClick={() => setAcao(null)}>
                      Cancelar
                    </button>
                  </div>
                </div>
              )}

              {encaminhandoEste && (
                <div className="acao-inline">
                  {parceiros.length === 0 ? (
                    <p className="suave">
                      Nenhum parceiro cadastrado. <Link to="/operador/parceiros">Cadastrar parceiro</Link>
                    </p>
                  ) : (
                    <label className="campo">
                      <span>Parceiro estratégico</span>
                      <select value={parceiroId} onChange={(e) => setParceiroId(e.target.value)}>
                        {parceiros.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.nome}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  <div className="linha-botoes">
                    <button
                      type="button"
                      className="btn btn-aprovar"
                      disabled={emProcessamento || parceiros.length === 0}
                      onClick={() => confirmarEncaminhamento(item.id)}
                    >
                      Confirmar encaminhamento
                    </button>
                    <button type="button" className="btn" onClick={() => setAcao(null)}>
                      Cancelar
                    </button>
                  </div>
                </div>
              )}
            </article>
          );
        })}
      </div>

      {dados && totalPaginas > 1 && (
        <div className="paginacao">
          <button type="button" className="btn" disabled={pagina <= 1} onClick={() => setPagina(pagina - 1)}>
            Anterior
          </button>
          <span>
            Página {pagina} de {totalPaginas}
          </span>
          <button type="button" className="btn" disabled={pagina >= totalPaginas} onClick={() => setPagina(pagina + 1)}>
            Próxima
          </button>
        </div>
      )}
    </>
  );
}