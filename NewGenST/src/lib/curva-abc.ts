import type {
  BancoRelatorioResumo,
  MovimentacaoDetalhe,
  RetiradaDispositivoDetalhe,
} from "@/types/estoque";
import type { StatusEstoque } from "./estoque-domain";

export type ClasseAbc = "A" | "B" | "C";

export type CriterioCurvaAbc = "RETIRADAS" | "QUANTIDADE";

export type EscopoSaidaAbc =
  | "TODAS_SAIDAS"
  | "APENAS_RETIRADAS"
  | "APENAS_BAIXAS";

export type PeriodoPredefinidoAbc =
  | "7D"
  | "30D"
  | "90D"
  | "TODOS"
  | "PERSONALIZADO";

export interface ItemCurvaAbc {
  posicao: number;
  bancoItemId: number;
  codigoBanco: string;
  nome: string;
  unidade: string;
  quantidadeEstoqueAtual: number;
  estoqueMinimo: number;
  statusEstoque: StatusEstoque;
  quantidadeRetiradas: number;
  quantidadeBaixas: number;
  frequenciaTotal: number;
  quantidadeUtilizada: number;
  valorAnalisado: number;
  percentualIndividual: number;
  percentualAcumulado: number;
  classe: ClasseAbc;
  semMovimentacaoNoPeriodo: boolean;
}

export interface ResumoClasseAbc {
  classe: ClasseAbc;
  titulo: string;
  faixaReferencia: string;
  quantidadeItens: number;
  percentualItensCatalogo: number;
  somaValorAnalisado: number;
  somaRetiradas: number;
  somaQuantidadeUtilizada: number;
  percentualDemanda: number;
  recomendacaoGestao: string;
}

export interface ResultadoCurvaAbc {
  itens: ItemCurvaAbc[];
  itensComUtilizacao: ItemCurvaAbc[];
  resumoClasses: Record<ClasseAbc, ResumoClasseAbc>;
  totalRetiradasPeriodo: number;
  totalQuantidadeUtilizadaPeriodo: number;
  totalValorAnalisado: number;
  totalMateriaisAnalisados: number;
  totalMateriaisComUso: number;
  alertasReposicaoClasseA: ItemCurvaAbc[];
}

export interface OpcoesCalculoCurvaAbc {
  bancos: BancoRelatorioResumo[];
  retiradas: RetiradaDispositivoDetalhe[];
  movimentacoes: MovimentacaoDetalhe[];
  criterio: CriterioCurvaAbc;
  escopo: EscopoSaidaAbc;
  dataInicio?: Date | null;
  dataFim?: Date | null;
  incluirSemUso?: boolean;
}

function dentroDoPeriodo(
  valorData: string | Date | null | undefined,
  inicio?: Date | null,
  fim?: Date | null
): boolean {
  if (!inicio && !fim) return true;
  if (!valorData) return false;

  const data = valorData instanceof Date ? valorData : new Date(valorData);
  if (Number.isNaN(data.getTime())) return false;

  if (inicio && data.getTime() < inicio.getTime()) return false;
  if (fim && data.getTime() > fim.getTime()) return false;
  return true;
}

/**
 * Classifica o item em A (~80% da demanda acumulada), B (próximos ~15%, até 95%)
 * ou C (~5% restantes), respeitando fielmente o corte de Pareto mesmo em catálogos enxutos.
 */
function definirClasseAbc(
  indice: number,
  valorAnalisado: number,
  percentualIndividual: number,
  acumuladoAnterior: number,
  percentualAcumulado: number
): ClasseAbc {
  if (valorAnalisado <= 0) {
    return "C";
  }

  // O item líder de utilização é sempre Classe A
  if (indice === 0) {
    return "A";
  }

  // Faixa A: até ~80% da demanda acumulada
  if (
    percentualAcumulado <= 80.0001 ||
    (acumuladoAnterior < 80 && 80 - acumuladoAnterior >= percentualIndividual / 2)
  ) {
    return "A";
  }

  // Faixa B: próximos ~15% (de 80% até ~95% da demanda acumulada)
  if (
    percentualAcumulado <= 95.0001 ||
    (acumuladoAnterior < 95 && 95 - acumuladoAnterior >= percentualIndividual / 2)
  ) {
    return "B";
  }

  // Faixa C: últimos ~5% restantes
  return "C";
}

export function calcularCurvaAbc({
  bancos,
  retiradas,
  movimentacoes,
  criterio,
  escopo,
  dataInicio,
  dataFim,
  incluirSemUso = true,
}: OpcoesCalculoCurvaAbc): ResultadoCurvaAbc {
  // Mapa base de todos os materiais/equipamentos cadastrados
  const mapaMateriais = new Map<
    number,
    {
      bancoItemId: number;
      codigoBanco: string;
      nome: string;
      unidade: string;
      quantidadeEstoqueAtual: number;
      estoqueMinimo: number;
      statusEstoque: StatusEstoque;
      retiradasDispositivoCount: number;
      movRetiradasCount: number;
      movRetiradasVolume: number;
      baixasCount: number;
      baixasVolume: number;
    }
  >();

  for (const b of bancos) {
    mapaMateriais.set(b.id, {
      bancoItemId: b.id,
      codigoBanco: b.codigoBanco,
      nome: b.nome,
      unidade: b.unidade,
      quantidadeEstoqueAtual: b.quantidade,
      estoqueMinimo: b.estoqueMinimo,
      statusEstoque: b.statusEstoque,
      retiradasDispositivoCount: 0,
      movRetiradasCount: 0,
      movRetiradasVolume: 0,
      baixasCount: 0,
      baixasVolume: 0,
    });
  }

  const garantirEntradaMapa = (
    bancoItemId: number,
    nomeFallback?: string,
    codigoFallback?: string,
    unidadeFallback?: string
  ) => {
    let reg = mapaMateriais.get(bancoItemId);
    if (!reg) {
      reg = {
        bancoItemId,
        codigoBanco: codigoFallback || `ID-${bancoItemId}`,
        nome: nomeFallback || `Material #${bancoItemId}`,
        unidade: unidadeFallback || "un",
        quantidadeEstoqueAtual: 0,
        estoqueMinimo: 0,
        statusEstoque: "OK",
        retiradasDispositivoCount: 0,
        movRetiradasCount: 0,
        movRetiradasVolume: 0,
        baixasCount: 0,
        baixasVolume: 0,
      };
      mapaMateriais.set(bancoItemId, reg);
    }
    return reg;
  };

  // 1. Contabiliza retiradas individuais de dispositivos no período
  if (escopo === "TODAS_SAIDAS" || escopo === "APENAS_RETIRADAS") {
    for (const r of retiradas) {
      if (!dentroDoPeriodo(r.dataHoraRetirada, dataInicio, dataFim)) continue;
      const reg = garantirEntradaMapa(
        r.bancoItemId,
        r.nomeBanco,
        r.codigoBanco,
        r.unidade
      );
      reg.retiradasDispositivoCount += 1;
    }
  }

  // 2. Contabiliza movimentações de saída (RETIRADA e BAIXA) no período
  for (const m of movimentacoes) {
    const tipoUpper = String(m.tipo || "").toUpperCase();
    if (tipoUpper !== "RETIRADA" && tipoUpper !== "BAIXA") continue;

    if (escopo === "APENAS_RETIRADAS" && tipoUpper !== "RETIRADA") continue;
    if (escopo === "APENAS_BAIXAS" && tipoUpper !== "BAIXA") continue;
    if (!dentroDoPeriodo(m.data, dataInicio, dataFim)) continue;

    const reg = garantirEntradaMapa(
      m.bancoItemId,
      m.nomeBanco,
      m.codigoBanco,
      m.unidade
    );

    const qtd = Math.max(0, Number(m.quantidade) || 0);
    if (tipoUpper === "RETIRADA") {
      reg.movRetiradasCount += 1;
      reg.movRetiradasVolume = Number(
        (reg.movRetiradasVolume + qtd).toFixed(4)
      );
    } else if (tipoUpper === "BAIXA") {
      reg.baixasCount += 1;
      reg.baixasVolume = Number((reg.baixasVolume + qtd).toFixed(4));
    }
  }

  // 3. Consolida frequência de retiradas e volume total utilizado sem duplicidade
  const consolidados = Array.from(mapaMateriais.values()).map((reg) => {
    const qtdRetiradasEfetivas = Math.max(
      reg.retiradasDispositivoCount,
      reg.movRetiradasCount
    );
    const volumeRetiradasEfetivo =
      reg.movRetiradasVolume > 0
        ? reg.movRetiradasVolume
        : reg.retiradasDispositivoCount;

    const frequenciaTotal =
      escopo === "APENAS_RETIRADAS"
        ? qtdRetiradasEfetivas
        : escopo === "APENAS_BAIXAS"
          ? reg.baixasCount
          : qtdRetiradasEfetivas + reg.baixasCount;

    const quantidadeUtilizada = Number(
      (
        (escopo === "APENAS_BAIXAS" ? 0 : volumeRetiradasEfetivo) +
        (escopo === "APENAS_RETIRADAS" ? 0 : reg.baixasVolume)
      ).toFixed(4)
    );

    const valorAnalisado =
      criterio === "RETIRADAS" ? frequenciaTotal : quantidadeUtilizada;

    return {
      ...reg,
      quantidadeRetiradas: qtdRetiradasEfetivas,
      quantidadeBaixas: reg.baixasCount,
      frequenciaTotal,
      quantidadeUtilizada,
      valorAnalisado,
    };
  });

  const filtradosUso = incluirSemUso
    ? consolidados
    : consolidados.filter((item) => item.valorAnalisado > 0);

  // 4. Ordena em ordem decrescente de utilização
  filtradosUso.sort((a, b) => {
    if (b.valorAnalisado !== a.valorAnalisado) {
      return b.valorAnalisado - a.valorAnalisado;
    }
    if (b.quantidadeUtilizada !== a.quantidadeUtilizada) {
      return b.quantidadeUtilizada - a.quantidadeUtilizada;
    }
    if (b.frequenciaTotal !== a.frequenciaTotal) {
      return b.frequenciaTotal - a.frequenciaTotal;
    }
    return a.nome.localeCompare(b.nome, "pt-BR");
  });

  const totalValorAnalisado = Number(
    filtradosUso.reduce((acc, i) => acc + i.valorAnalisado, 0).toFixed(4)
  );
  const totalRetiradasPeriodo = filtradosUso.reduce(
    (acc, i) => acc + i.frequenciaTotal,
    0
  );
  const totalQuantidadeUtilizadaPeriodo = Number(
    filtradosUso.reduce((acc, i) => acc + i.quantidadeUtilizada, 0).toFixed(4)
  );

  // 5. Calcula % individual, % acumulado e Classe A / B / C
  let somaAcumuladaPct = 0;

  const itensClassificados: ItemCurvaAbc[] = filtradosUso.map((item, idx) => {
    const pctIndividual =
      totalValorAnalisado > 0
        ? (item.valorAnalisado / totalValorAnalisado) * 100
        : 0;
    const acumuladoAnterior = somaAcumuladaPct;
    somaAcumuladaPct =
      item.valorAnalisado > 0
        ? Math.min(100, somaAcumuladaPct + pctIndividual)
        : somaAcumuladaPct;

    const classe = definirClasseAbc(
      idx,
      item.valorAnalisado,
      pctIndividual,
      acumuladoAnterior,
      somaAcumuladaPct
    );

    return {
      posicao: idx + 1,
      bancoItemId: item.bancoItemId,
      codigoBanco: item.codigoBanco,
      nome: item.nome,
      unidade: item.unidade,
      quantidadeEstoqueAtual: item.quantidadeEstoqueAtual,
      estoqueMinimo: item.estoqueMinimo,
      statusEstoque: item.statusEstoque,
      quantidadeRetiradas: item.quantidadeRetiradas,
      quantidadeBaixas: item.quantidadeBaixas,
      frequenciaTotal: item.frequenciaTotal,
      quantidadeUtilizada: item.quantidadeUtilizada,
      valorAnalisado: item.valorAnalisado,
      percentualIndividual: Number(pctIndividual.toFixed(2)),
      percentualAcumulado: Number(
        (item.valorAnalisado > 0 ? somaAcumuladaPct : 100).toFixed(2)
      ),
      classe,
      semMovimentacaoNoPeriodo: item.valorAnalisado <= 0,
    };
  });

  const itensComUtilizacao = itensClassificados.filter(
    (i) => !i.semMovimentacaoNoPeriodo
  );

  const totalCatalogoParaPct = Math.max(itensClassificados.length, 1);

  const montarResumo = (
    classe: ClasseAbc,
    titulo: string,
    faixaReferencia: string,
    recomendacaoGestao: string
  ): ResumoClasseAbc => {
    const daClasse = itensClassificados.filter((i) => i.classe === classe);
    const somaValor = Number(
      daClasse.reduce((acc, i) => acc + i.valorAnalisado, 0).toFixed(4)
    );
    const somaRet = daClasse.reduce((acc, i) => acc + i.frequenciaTotal, 0);
    const somaQtd = Number(
      daClasse.reduce((acc, i) => acc + i.quantidadeUtilizada, 0).toFixed(4)
    );
    const pctDemanda =
      totalValorAnalisado > 0 ? (somaValor / totalValorAnalisado) * 100 : 0;

    return {
      classe,
      titulo,
      faixaReferencia,
      quantidadeItens: daClasse.length,
      percentualItensCatalogo: Number(
        ((daClasse.length / totalCatalogoParaPct) * 100).toFixed(1)
      ),
      somaValorAnalisado: somaValor,
      somaRetiradas: somaRet,
      somaQuantidadeUtilizada: somaQtd,
      percentualDemanda: Number(pctDemanda.toFixed(1)),
      recomendacaoGestao,
    };
  };

  const resumoClasses: Record<ClasseAbc, ResumoClasseAbc> = {
    A: montarResumo(
      "A",
      "Classe A — Alta Utilização",
      "~80% da demanda acumulada",
      "Prioridade máxima: monitoramento rigoroso de saldo, reposição antecipada e disponibilidade garantida."
    ),
    B: montarResumo(
      "B",
      "Classe B — Utilização Intermediária",
      "Próximos ~15% da demanda",
      "Controle moderado: revisões periódicas de estoque mínimo e reposição programada."
    ),
    C: montarResumo(
      "C",
      "Classe C — Baixa Utilização",
      "Últimos ~5% da demanda",
      "Controle simplificado: reposição sob demanda para evitar excesso de capital imobilizado."
    ),
  };

  const alertasReposicaoClasseA = itensComUtilizacao.filter(
    (i) => i.classe === "A" && i.statusEstoque !== "OK"
  );

  return {
    itens: itensClassificados,
    itensComUtilizacao,
    resumoClasses,
    totalRetiradasPeriodo,
    totalQuantidadeUtilizadaPeriodo,
    totalValorAnalisado,
    totalMateriaisAnalisados: itensClassificados.length,
    totalMateriaisComUso: itensComUtilizacao.length,
    alertasReposicaoClasseA,
  };
}
