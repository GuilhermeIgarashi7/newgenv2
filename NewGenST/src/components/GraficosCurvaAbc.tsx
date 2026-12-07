"use client";

import React, { useMemo, useState } from "react";
import {
  calcularCurvaAbc,
  type ClasseAbc,
  type CriterioCurvaAbc,
  type EscopoSaidaAbc,
  type PeriodoPredefinidoAbc,
} from "@/lib/curva-abc";
import { STATUS_CONFIG } from "@/lib/estoque-domain";
import type {
  BancoRelatorioResumo,
  MovimentacaoDetalhe,
  RetiradaDispositivoDetalhe,
} from "@/types/estoque";
import {
  AlertTriangle,
  BarChart3,
  Calendar,
  Download,
  ExternalLink,
  Info,
  Layers,
  PieChart,
  TrendingUp,
} from "lucide-react";

interface GraficosCurvaAbcProps {
  bancos: BancoRelatorioResumo[];
  retiradas: RetiradaDispositivoDetalhe[];
  movimentacoes: MovimentacaoDetalhe[];
  onAbrirBancoDireto: (bancoId: number) => void;
}

const CORES_CLASSE: Record<
  ClasseAbc,
  {
    corSolida: string;
    corClara: string;
    badgeBg: string;
    badgeBorder: string;
    badgeText: string;
    gradienteId: string;
  }
> = {
  A: {
    corSolida: "#a855f7",
    corClara: "#e9d5ff",
    badgeBg: "bg-[#7c3aed]/30",
    badgeBorder: "border-[#c084fc]/60",
    badgeText: "text-[#e9d5ff]",
    gradienteId: "gradClasseA",
  },
  B: {
    corSolida: "#fbbf24",
    corClara: "#fde68a",
    badgeBg: "bg-[#fbbf24]/20",
    badgeBorder: "border-[#fbbf24]/55",
    badgeText: "text-[#fde68a]",
    gradienteId: "gradClasseB",
  },
  C: {
    corSolida: "#38bdf8",
    corClara: "#bae6fd",
    badgeBg: "bg-[#0284c7]/25",
    badgeBorder: "border-[#38bdf8]/50",
    badgeText: "text-[#bae6fd]",
    gradienteId: "gradClasseC",
  },
};

function formatarNumero(valor: number): string {
  if (Number.isInteger(valor)) return String(valor);
  return valor.toLocaleString("pt-BR", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  });
}

function truncarRotulo(texto: string, max = 13): string {
  if (texto.length <= max) return texto;
  return texto.slice(0, max - 1) + "…";
}

function dataParaInputISO(d: Date): string {
  const ano = d.getFullYear();
  const mes = String(d.getMonth() + 1).padStart(2, "0");
  const dia = String(d.getDate()).padStart(2, "0");
  return `${ano}-${mes}-${dia}`;
}

export default function GraficosCurvaAbc({
  bancos,
  retiradas,
  movimentacoes,
  onAbrirBancoDireto,
}: GraficosCurvaAbcProps) {
  const [periodo, setPeriodo] = useState<PeriodoPredefinidoAbc>("TODOS");
  const [dataInicioStr, setDataInicioStr] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() - 30);
    return dataParaInputISO(d);
  });
  const [dataFimStr, setDataFimStr] = useState(() =>
    dataParaInputISO(new Date())
  );

  const [criterio, setCriterio] = useState<CriterioCurvaAbc>("RETIRADAS");
  const [escopo, setEscopo] = useState<EscopoSaidaAbc>("TODAS_SAIDAS");
  const [incluirSemUso, setIncluirSemUso] = useState(true);
  const [indiceSelecionadoGrafico, setIndiceSelecionadoGrafico] =
    useState<number>(0);

  // Calcula intervalo de datas conforme o período escolhido
  const intervaloDatas = useMemo(() => {
    if (periodo === "TODOS") {
      return { inicio: null, fim: null };
    }

    if (periodo === "PERSONALIZADO") {
      const ini = dataInicioStr
        ? new Date(`${dataInicioStr}T00:00:00`)
        : null;
      const fim = dataFimStr ? new Date(`${dataFimStr}T23:59:59.999`) : null;
      return {
        inicio: ini && !Number.isNaN(ini.getTime()) ? ini : null,
        fim: fim && !Number.isNaN(fim.getTime()) ? fim : null,
      };
    }

    const dias = periodo === "7D" ? 7 : periodo === "30D" ? 30 : 90;
    const fim = new Date();
    const inicio = new Date(fim.getTime() - dias * 24 * 60 * 60 * 1000);
    return { inicio, fim };
  }, [periodo, dataInicioStr, dataFimStr]);

  const analiseAbc = useMemo(
    () =>
      calcularCurvaAbc({
        bancos,
        retiradas,
        movimentacoes,
        criterio,
        escopo,
        dataInicio: intervaloDatas.inicio,
        dataFim: intervaloDatas.fim,
        incluirSemUso,
      }),
    [bancos, retiradas, movimentacoes, criterio, escopo, intervaloDatas, incluirSemUso]
  );

  const itensGraficoPareto = analiseAbc.itensComUtilizacao;
  const indiceSeguro =
    itensGraficoPareto.length > 0
      ? Math.min(indiceSelecionadoGrafico, itensGraficoPareto.length - 1)
      : -1;
  const itemDestacado =
    indiceSeguro >= 0 ? itensGraficoPareto[indiceSeguro] : null;

  // Exportação da tabela da Curva ABC em CSV (compatível com Excel)
  const exportarCsv = () => {
    const cabecalho = [
      "Posicao",
      "Codigo_Material",
      "Material_Equipamento",
      "Unidade",
      "Qtd_Retiradas",
      "Qtd_Total_Utilizada",
      "Participacao_Individual_Pct",
      "Participacao_Acumulada_Pct",
      "Classe_ABC",
      "Estoque_Atual",
      "Estoque_Minimo",
    ];

    const linhas = analiseAbc.itens.map((item) => [
      item.posicao,
      `"${item.codigoBanco.replace(/"/g, '""')}"`,
      `"${item.nome.replace(/"/g, '""')}"`,
      item.unidade,
      item.frequenciaTotal,
      String(item.quantidadeUtilizada).replace(".", ","),
      String(item.percentualIndividual).replace(".", ","),
      String(item.percentualAcumulado).replace(".", ","),
      `Classe ${item.classe}`,
      String(item.quantidadeEstoqueAtual).replace(".", ","),
      String(item.estoqueMinimo).replace(".", ","),
    ]);

    const conteudoCsv =
      "\uFEFF" +
      [cabecalho.join(";"), ...linhas.map((l) => l.join(";"))].join("\n");

    const blob = new Blob([conteudoCsv], {
      type: "text/csv;charset=utf-8;",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `curva-abc-newgenst-${dataParaInputISO(new Date())}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  // Geometria do Gráfico SVG de Pareto (Barras + Curva Acumulada)
  const alturaSvg = 300;
  const padTop = 28;
  const padBottom = 68;
  const padLeft = 46;
  const padRight = 50;
  const larguraSvg = Math.max(600, itensGraficoPareto.length * 76 + padLeft + padRight);
  const largPlot = larguraSvg - padLeft - padRight;
  const altPlot = alturaSvg - padTop - padBottom;

  const maxValorBarra = useMemo(() => {
    if (itensGraficoPareto.length === 0) return 1;
    return Math.max(...itensGraficoPareto.map((i) => i.valorAnalisado), 1);
  }, [itensGraficoPareto]);

  const yCorte80 = padTop + altPlot * (1 - 0.8);
  const yCorte95 = padTop + altPlot * (1 - 0.95);

  const pontosPareto = useMemo(() => {
    const n = itensGraficoPareto.length;
    if (n === 0) return [];
    const largSlot = largPlot / n;

    return itensGraficoPareto.map((item, idx) => {
      const cx = padLeft + largSlot * idx + largSlot / 2;
      const largBarra = Math.min(44, Math.max(20, largSlot * 0.56));
      const altBarra = Math.max(
        3,
        (item.valorAnalisado / maxValorBarra) * altPlot
      );
      const yBarra = padTop + altPlot - altBarra;
      const yLinha =
        padTop + altPlot * (1 - Math.min(100, item.percentualAcumulado) / 100);

      return {
        item,
        idx,
        cx,
        xBarra: cx - largBarra / 2,
        yBarra,
        largBarra,
        altBarra,
        yLinha,
      };
    });
  }, [itensGraficoPareto, largPlot, altPlot, maxValorBarra]);

  const caminhoLinhaCurva = useMemo(() => {
    if (pontosPareto.length === 0) return "";
    return pontosPareto
      .map((p, i) => `${i === 0 ? "M" : "L"} ${p.cx.toFixed(1)} ${p.yLinha.toFixed(1)}`)
      .join(" ");
  }, [pontosPareto]);

  const caminhoAreaCurva = useMemo(() => {
    if (pontosPareto.length === 0) return "";
    const base = padTop + altPlot;
    const primeiro = pontosPareto[0];
    const ultimo = pontosPareto[pontosPareto.length - 1];
    return `${caminhoLinhaCurva} L ${ultimo.cx.toFixed(1)} ${base} L ${primeiro.cx.toFixed(1)} ${base} Z`;
  }, [pontosPareto, caminhoLinhaCurva, altPlot]);

  // Geometria do Gráfico de Rosca (Donut Chart) das Classes A, B e C
  const raioDonut = 64;
  const circunferenciaDonut = 2 * Math.PI * raioDonut;
  const classesLista: ClasseAbc[] = ["A", "B", "C"];

  const segmentosDonut = useMemo(() => {
    let acumuladoAnguloPct = 0;
    return classesLista.map((cl) => {
      const pct = analiseAbc.resumoClasses[cl].percentualDemanda;
      const comprimento = (pct / 100) * circunferenciaDonut;
      const offset = -((acumuladoAnguloPct / 100) * circunferenciaDonut);
      acumuladoAnguloPct += pct;
      return {
        classe: cl,
        pct,
        comprimento,
        offset,
        cor: CORES_CLASSE[cl].corSolida,
      };
    });
  }, [analiseAbc.resumoClasses, circunferenciaDonut]);

  const rotuloUnidadeMetrica =
    criterio === "RETIRADAS" ? "retirada(s)" : "unid. utilizadas";

  return (
    <div className="space-y-4">
      {/* Cabeçalho Explicativo + Exportar CSV */}
      <section className="rounded-2xl bg-gradient-to-br from-[#2a1b4e] via-[#211738] to-[#19112b] border border-[#4c357d] p-4 sm:p-5 space-y-3 shadow-lg">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1 max-w-2xl">
            <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#7c3aed]/30 border border-[#c084fc]/45 text-[10px] font-mono uppercase tracking-wider text-[#e9d5ff] font-bold">
              <TrendingUp className="h-3 w-3 text-[#d8b4fe]" />
              Análise de Pareto 80 · 15 · 5
            </div>
            <h3 className="text-base sm:text-lg font-extrabold text-[#f6f3ff]">
              Curva ABC por Utilização de Materiais e Dispositivos
            </h3>
            <p className="text-xs text-[#b5a4d9] leading-relaxed">
              Classifica os itens em ordem decrescente de demanda no período:{" "}
              <strong className="text-[#e9d5ff]">Classe A (~80%)</strong> alta
              utilização,{" "}
              <strong className="text-[#fde68a]">Classe B (~15%)</strong>{" "}
              intermediária e{" "}
              <strong className="text-[#bae6fd]">Classe C (~5%)</strong> menor
              frequência.
            </p>
          </div>

          {analiseAbc.itens.length > 0 && (
            <button
              type="button"
              onClick={exportarCsv}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#2f1e56] hover:bg-[#3f2973] border border-[#c084fc]/40 text-xs font-bold text-[#e9d5ff] cursor-pointer transition-colors shrink-0"
              title="Baixar planilha CSV da Curva ABC"
            >
              <Download className="h-3.5 w-3.5 text-[#d8b4fe]" />
              <span>Exportar CSV</span>
            </button>
          )}
        </div>

        {/* Barra de Filtros: Período + Critério + Tipo de Saída */}
        <div className="pt-2 border-t border-[#3a2961] space-y-3">
          {/* Linha 1: Período Selecionado */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] uppercase tracking-wider text-[#b5a4d9] font-semibold mr-1 inline-flex items-center gap-1">
                <Calendar className="h-3.5 w-3.5 text-[#c084fc]" />
                Período:
              </span>
              {(
                [
                  ["7D", "Últimos 7 dias"],
                  ["30D", "Últimos 30 dias"],
                  ["90D", "Últimos 90 dias"],
                  ["TODOS", "Todo o período"],
                  ["PERSONALIZADO", "Personalizado"],
                ] as const
              ).map(([idPer, label]) => (
                <button
                  key={idPer}
                  type="button"
                  onClick={() => {
                    setPeriodo(idPer);
                    setIndiceSelecionadoGrafico(0);
                  }}
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                    periodo === idPer
                      ? "bg-[#7c3aed] text-white shadow-xs"
                      : "bg-[#140e22] border border-[#3a2961] text-[#b5a4d9] hover:text-white"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {/* Datas personalizadas quando ativo */}
          {periodo === "PERSONALIZADO" && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-xl bg-[#140e22] border border-[#3a2961] p-3">
              <div>
                <label className="block text-[10px] uppercase tracking-wider text-[#b5a4d9] mb-1">
                  Data Inicial
                </label>
                <div className="campo-estoque py-2">
                  <input
                    type="date"
                    value={dataInicioStr}
                    onChange={(e) => setDataInicioStr(e.target.value)}
                  />
                </div>
              </div>
              <div>
                <label className="block text-[10px] uppercase tracking-wider text-[#b5a4d9] mb-1">
                  Data Final
                </label>
                <div className="campo-estoque py-2">
                  <input
                    type="date"
                    value={dataFimStr}
                    onChange={(e) => setDataFimStr(e.target.value)}
                  />
                </div>
              </div>
            </div>
          )}

          {/* Linha 2: Base de Classificação + Escopo */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <span className="block text-[10px] uppercase tracking-wider text-[#b5a4d9] mb-1">
                Base da Classificação ABC
              </span>
              <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-[#140e22] border border-[#3a2961] p-1">
                <button
                  type="button"
                  onClick={() => {
                    setCriterio("RETIRADAS");
                    setIndiceSelecionadoGrafico(0);
                  }}
                  className={`py-2 px-2 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                    criterio === "RETIRADAS"
                      ? "bg-[#7c3aed] text-white"
                      : "text-[#b5a4d9] hover:text-white"
                  }`}
                >
                  Nº de Retiradas
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCriterio("QUANTIDADE");
                    setIndiceSelecionadoGrafico(0);
                  }}
                  className={`py-2 px-2 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                    criterio === "QUANTIDADE"
                      ? "bg-[#7c3aed] text-white"
                      : "text-[#b5a4d9] hover:text-white"
                  }`}
                >
                  Qtd. Total Utilizada
                </button>
              </div>
            </div>

            <div>
              <span className="block text-[10px] uppercase tracking-wider text-[#b5a4d9] mb-1">
                Tipo de Movimentação Considerada
              </span>
              <div className="campo-estoque py-1.5">
                <select
                  value={escopo}
                  onChange={(e) => {
                    setEscopo(e.target.value as EscopoSaidaAbc);
                    setIndiceSelecionadoGrafico(0);
                  }}
                  className="text-xs font-semibold"
                >
                  <option value="TODAS_SAIDAS">
                    Retiradas de Uso + Baixas de Consumo (Todas)
                  </option>
                  <option value="APENAS_RETIRADAS">
                    Apenas Retiradas de Dispositivos / Uso
                  </option>
                  <option value="APENAS_BAIXAS">
                    Apenas Baixas Definitivas / Consumo
                  </option>
                </select>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Cards de Resumo das 3 Categorias: Classe A (~80%), Classe B (~15%), Classe C (~5%) */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        {classesLista.map((cl) => {
          const info = analiseAbc.resumoClasses[cl];
          const estilo = CORES_CLASSE[cl];

          return (
            <div
              key={cl}
              className="rounded-2xl bg-[#211738] border border-[#3a2961] p-4 space-y-2.5 relative overflow-hidden"
            >
              <div
                className="absolute top-0 left-0 right-0 h-1"
                style={{ backgroundColor: estilo.corSolida }}
              />

              <div className="flex items-center justify-between gap-2">
                <span
                  className={`text-xs font-extrabold px-2.5 py-0.5 rounded-md border ${estilo.badgeBg} ${estilo.badgeBorder} ${estilo.badgeText}`}
                >
                  CLASSE {cl}
                </span>
                <span className="text-[11px] font-mono text-[#b5a4d9]">
                  Meta {cl === "A" ? "~80%" : cl === "B" ? "~15%" : "~5%"}
                </span>
              </div>

              <div>
                <div className="flex items-baseline gap-2">
                  <strong
                    className="text-2xl font-extrabold"
                    style={{ color: estilo.corClara }}
                  >
                    {info.percentualDemanda.toFixed(1)}%
                  </strong>
                  <span className="text-xs text-[#b5a4d9]">da demanda</span>
                </div>
                <p className="text-xs text-[#f6f3ff] font-semibold mt-0.5">
                  {info.quantidadeItens} material(is) (
                  {info.percentualItensCatalogo}% do catálogo)
                </p>
                <p className="text-[11px] font-mono text-[#b5a4d9] mt-0.5">
                  {info.somaRetiradas} retirada(s) ·{" "}
                  {formatarNumero(info.somaQuantidadeUtilizada)} un. mov.
                </p>
              </div>

              <p className="text-[11px] text-[#b5a4d9] leading-snug pt-2 border-t border-[#3a2961]/80">
                {info.recomendacaoGestao}
              </p>
            </div>
          );
        })}
      </div>

      {/* Alerta Estratégico: Itens Classe A com Estoque Baixo ou Crítico */}
      {analiseAbc.alertasReposicaoClasseA.length > 0 && (
        <section className="rounded-2xl bg-[#341830] border border-[#fb7185]/55 p-4 space-y-2">
          <div className="flex items-center gap-2 text-xs font-bold text-[#fecdd3] uppercase tracking-wider">
            <AlertTriangle className="h-4 w-4 text-[#fb7185] shrink-0" />
            <span>
              Atenção Prioritária de Reposição — Classe A com Estoque Baixo /
              Crítico
            </span>
          </div>
          <p className="text-xs text-[#f9d8e0]">
            Os itens abaixo concentram a maior utilização da empresa (
            <strong>Classe A</strong>) e estão com saldo reduzido na base:
          </p>
          <div className="flex flex-wrap gap-2 pt-1">
            {analiseAbc.alertasReposicaoClasseA.map((item) => (
              <button
                key={item.bancoItemId}
                type="button"
                onClick={() => onAbrirBancoDireto(item.bancoItemId)}
                className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-[#1f0e22] hover:bg-[#2d1431] border border-[#fb7185]/45 text-xs text-white cursor-pointer"
              >
                <strong className="font-bold">{item.nome}</strong>
                <span className="font-mono text-[#fb7185]">
                  (Saldo: {item.quantidadeEstoqueAtual} {item.unidade} / Mín:{" "}
                  {item.estoqueMinimo})
                </span>
                <ExternalLink className="h-3 w-3 text-[#d8b4fe]" />
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Caso não haja nenhuma movimentação no período selecionado */}
      {itensGraficoPareto.length === 0 ? (
        <section className="rounded-2xl bg-[#211738] border border-[#3a2961] p-8 text-center space-y-3">
          <BarChart3 className="h-10 w-10 text-[#c084fc] mx-auto opacity-80" />
          <h4 className="text-base font-bold text-[#f6f3ff]">
            Nenhuma retirada ou utilização registrada neste período
          </h4>
          <p className="text-xs text-[#b5a4d9] max-w-md mx-auto leading-relaxed">
            Assim que houver retiradas de dispositivos ou baixas de materiais no
            período selecionado, o Gráfico de Pareto da Curva ABC e o Gráfico de
            Distribuição serão gerados automaticamente aqui.
          </p>
          {periodo !== "TODOS" && (
            <button
              type="button"
              onClick={() => setPeriodo("TODOS")}
              className="px-4 py-2 rounded-xl bg-[#7c3aed] hover:bg-[#8b5cf6] text-xs font-bold text-white cursor-pointer"
            >
              Ver Todo o Período Histórico
            </button>
          )}
        </section>
      ) : (
        <>
          {/* ==================== GRÁFICO 1: CURVA DE PARETO ABC ==================== */}
          <section className="rounded-2xl bg-[#211738] border border-[#3a2961] p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="text-sm sm:text-base font-bold text-[#f6f3ff] flex items-center gap-2">
                  <BarChart3 className="h-4 w-4 text-[#c084fc]" />
                  Gráfico da Curva ABC (Pareto — Utilização × Demanda Acumulada)
                </h4>
                <p className="text-xs text-[#b5a4d9]">
                  Toque ou passe o cursor sobre qualquer barra para inspecionar o
                  material.
                </p>
              </div>

              {/* Legenda compacta */}
              <div className="flex flex-wrap items-center gap-3 text-[11px]">
                <span className="inline-flex items-center gap-1.5 text-[#e9d5ff]">
                  <span className="h-2.5 w-2.5 rounded-xs bg-[#a855f7]" />
                  Classe A (~80%)
                </span>
                <span className="inline-flex items-center gap-1.5 text-[#fde68a]">
                  <span className="h-2.5 w-2.5 rounded-xs bg-[#fbbf24]" />
                  Classe B (~15%)
                </span>
                <span className="inline-flex items-center gap-1.5 text-[#bae6fd]">
                  <span className="h-2.5 w-2.5 rounded-xs bg-[#38bdf8]" />
                  Classe C (~5%)
                </span>
                <span className="inline-flex items-center gap-1.5 text-[#f472b6] font-semibold">
                  <span className="h-0.5 w-4 bg-[#f472b6] inline-block" />%
                  Acumulado
                </span>
              </div>
            </div>

            {/* Painel Interativo do Item em Destaque no Gráfico */}
            {itemDestacado && (
              <div className="rounded-xl bg-[#140e22] border border-[#4c357d] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`font-extrabold px-2 py-0.5 rounded border text-[11px] ${CORES_CLASSE[itemDestacado.classe].badgeBg} ${CORES_CLASSE[itemDestacado.classe].badgeBorder} ${CORES_CLASSE[itemDestacado.classe].badgeText}`}
                  >
                    #{itemDestacado.posicao} · Classe {itemDestacado.classe}
                  </span>
                  <strong className="text-[#f6f3ff] text-sm">
                    {itemDestacado.nome}
                  </strong>
                  <span className="font-mono text-[11px] text-[#b5a4d9]">
                    ({itemDestacado.codigoBanco})
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                  <span className="text-[#b5a4d9]">
                    Utilização:{" "}
                    <strong className="text-white font-mono">
                      {formatarNumero(itemDestacado.valorAnalisado)}{" "}
                      {criterio === "RETIRADAS"
                        ? "retirada(s)"
                        : itemDestacado.unidade}
                    </strong>
                  </span>
                  <span className="text-[#b5a4d9]">
                    Individual:{" "}
                    <strong className="text-[#d8b4fe] font-mono">
                      {itemDestacado.percentualIndividual.toFixed(1)}%
                    </strong>
                  </span>
                  <span className="text-[#b5a4d9]">
                    Acumulado:{" "}
                    <strong className="text-[#f472b6] font-mono">
                      {itemDestacado.percentualAcumulado.toFixed(1)}%
                    </strong>
                  </span>
                </div>
              </div>
            )}

            {/* Área SVG Responsiva com Scroll Horizontal Suave para Muitos Itens */}
            <div className="w-full overflow-x-auto rounded-xl bg-[#140e22] border border-[#3a2961] p-2">
              <svg
                viewBox={`0 0 ${larguraSvg} ${alturaSvg}`}
                className="w-full min-w-[560px] h-72 select-none"
                role="img"
                aria-label="Gráfico de Pareto da Curva ABC por Utilização"
              >
                <defs>
                  <linearGradient id="gradClasseA" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#c084fc" />
                    <stop offset="100%" stopColor="#6d28d9" />
                  </linearGradient>
                  <linearGradient id="gradClasseB" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#fde68a" />
                    <stop offset="100%" stopColor="#d97706" />
                  </linearGradient>
                  <linearGradient id="gradClasseC" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#7dd3fc" />
                    <stop offset="100%" stopColor="#0284c7" />
                  </linearGradient>
                  <linearGradient
                    id="gradAreaAcumulada"
                    x1="0"
                    y1="0"
                    x2="0"
                    y2="1"
                  >
                    <stop offset="0%" stopColor="#f472b6" stopOpacity="0.22" />
                    <stop offset="100%" stopColor="#f472b6" stopOpacity="0.0" />
                  </linearGradient>
                </defs>

                {/* Grade Horizontal (0%, 25%, 50%, 75%, 100%) */}
                {[0, 0.25, 0.5, 0.75, 1].map((fator) => {
                  const y = padTop + altPlot * (1 - fator);
                  const valEsq = maxValorBarra * fator;
                  const valDir = Math.round(fator * 100);
                  return (
                    <g key={fator}>
                      <line
                        x1={padLeft}
                        y1={y}
                        x2={larguraSvg - padRight}
                        y2={y}
                        stroke="#2d1f4d"
                        strokeWidth="1"
                      />
                      {/* Rótulo Eixo Esquerdo (Quantidade) */}
                      <text
                        x={padLeft - 8}
                        y={y + 4}
                        textAnchor="end"
                        fill="#9f8cc7"
                        fontSize="10"
                        fontFamily="monospace"
                      >
                        {formatarNumero(Number(valEsq.toFixed(1)))}
                      </text>
                      {/* Rótulo Eixo Direito (% Acumulado) */}
                      <text
                        x={larguraSvg - padRight + 8}
                        y={y + 4}
                        textAnchor="start"
                        fill="#f472b6"
                        fontSize="10"
                        fontFamily="monospace"
                      >
                        {valDir}%
                      </text>
                    </g>
                  );
                })}

                {/* Linha de Corte 80% (Classe A) */}
                <line
                  x1={padLeft}
                  y1={yCorte80}
                  x2={larguraSvg - padRight}
                  y2={yCorte80}
                  stroke="#c084fc"
                  strokeWidth="1.2"
                  strokeDasharray="5 4"
                  opacity="0.8"
                />
                <text
                  x={padLeft + 6}
                  y={yCorte80 - 5}
                  fill="#d8b4fe"
                  fontSize="9.5"
                  fontWeight="bold"
                >
                  80% — Limite Classe A
                </text>

                {/* Linha de Corte 95% (Classe B) */}
                <line
                  x1={padLeft}
                  y1={yCorte95}
                  x2={larguraSvg - padRight}
                  y2={yCorte95}
                  stroke="#fbbf24"
                  strokeWidth="1.1"
                  strokeDasharray="4 4"
                  opacity="0.7"
                />
                <text
                  x={larguraSvg - padRight - 6}
                  y={yCorte95 - 4}
                  textAnchor="end"
                  fill="#fde68a"
                  fontSize="9.5"
                  fontWeight="bold"
                >
                  95% — Limite Classe B
                </text>

                {/* Área sombreada sob a Curva Acumulada */}
                {pontosPareto.length > 1 && (
                  <path d={caminhoAreaCurva} fill="url(#gradAreaAcumulada)" />
                )}

                {/* Barras Decrescentes de Utilização */}
                {pontosPareto.map((p) => {
                  const ativo = p.idx === indiceSeguro;
                  const cfg = CORES_CLASSE[p.item.classe];
                  return (
                    <g
                      key={p.item.bancoItemId}
                      className="cursor-pointer"
                      onMouseEnter={() => setIndiceSelecionadoGrafico(p.idx)}
                      onClick={() => setIndiceSelecionadoGrafico(p.idx)}
                    >
                      {/* Fundo clicável da coluna */}
                      <rect
                        x={p.cx - largPlot / itensGraficoPareto.length / 2}
                        y={padTop}
                        width={largPlot / itensGraficoPareto.length}
                        height={altPlot}
                        fill={ativo ? "rgba(192, 132, 252, 0.08)" : "transparent"}
                      />

                      {/* Barra do material */}
                      <rect
                        x={p.xBarra}
                        y={p.yBarra}
                        width={p.largBarra}
                        height={p.altBarra}
                        rx="6"
                        fill={`url(#${cfg.gradienteId})`}
                        stroke={ativo ? "#ffffff" : cfg.corClara}
                        strokeWidth={ativo ? "1.8" : "0.6"}
                      />

                      {/* Valor numérico sobre a barra */}
                      <text
                        x={p.cx}
                        y={Math.max(14, p.yBarra - 6)}
                        textAnchor="middle"
                        fill="#f6f3ff"
                        fontSize="10"
                        fontWeight="bold"
                        fontFamily="monospace"
                      >
                        {formatarNumero(p.item.valorAnalisado)}
                      </text>

                      {/* Rótulo do material no eixo X + Classe */}
                      <text
                        x={p.cx}
                        y={padTop + altPlot + 18}
                        textAnchor="middle"
                        fill={ativo ? "#ffffff" : "#d8b4fe"}
                        fontSize="10.5"
                        fontWeight={ativo ? "bold" : "normal"}
                      >
                        {truncarRotulo(p.item.nome, 12)}
                      </text>
                      <text
                        x={p.cx}
                        y={padTop + altPlot + 33}
                        textAnchor="middle"
                        fill={cfg.corClara}
                        fontSize="9.5"
                        fontWeight="bold"
                        fontFamily="monospace"
                      >
                        [{p.item.classe}] {p.item.percentualIndividual.toFixed(1)}%
                      </text>
                    </g>
                  );
                })}

                {/* Linha da Curva Acumulada (Pareto) */}
                {pontosPareto.length > 1 && (
                  <path
                    d={caminhoLinhaCurva}
                    fill="none"
                    stroke="#f472b6"
                    strokeWidth="2.6"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                )}

                {/* Pontos da Curva Acumulada */}
                {pontosPareto.map((p) => {
                  const ativo = p.idx === indiceSeguro;
                  return (
                    <g
                      key={`pt-${p.item.bancoItemId}`}
                      className="cursor-pointer"
                      onMouseEnter={() => setIndiceSelecionadoGrafico(p.idx)}
                      onClick={() => setIndiceSelecionadoGrafico(p.idx)}
                    >
                      <circle
                        cx={p.cx}
                        cy={p.yLinha}
                        r={ativo ? 6 : 4.2}
                        fill="#140e22"
                        stroke="#f472b6"
                        strokeWidth={ativo ? "3" : "2.2"}
                      />
                      <text
                        x={p.cx}
                        y={Math.max(13, p.yLinha - 9)}
                        textAnchor="middle"
                        fill="#fbcfe8"
                        fontSize="9.5"
                        fontWeight="bold"
                        fontFamily="monospace"
                      >
                        {p.item.percentualAcumulado.toFixed(0)}%
                      </text>
                    </g>
                  );
                })}
              </svg>
            </div>
          </section>

          {/* ==================== GRÁFICO 2: ROSCA ABC + COMPARATIVO CATÁLOGO VS DEMANDA ==================== */}
          <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
            {/* Rosca SVG */}
            <section className="md:col-span-5 rounded-2xl bg-[#211738] border border-[#3a2961] p-4 sm:p-5 flex flex-col justify-between">
              <div>
                <h4 className="text-sm font-bold text-[#f6f3ff] flex items-center gap-2">
                  <PieChart className="h-4 w-4 text-[#c084fc]" />
                  Distribuição da Demanda por Classe
                </h4>
                <p className="text-xs text-[#b5a4d9] mt-0.5">
                  Proporção sobre{" "}
                  <strong className="text-white">
                    {formatarNumero(analiseAbc.totalValorAnalisado)}{" "}
                    {rotuloUnidadeMetrica}
                  </strong>
                </p>
              </div>

              <div className="my-3 flex items-center justify-center">
                <svg
                  viewBox="0 0 180 180"
                  className="w-44 h-44"
                  role="img"
                  aria-label="Gráfico de rosca das Classes A, B e C"
                >
                  <circle
                    cx="90"
                    cy="90"
                    r={raioDonut}
                    fill="none"
                    stroke="#140e22"
                    strokeWidth="22"
                  />
                  {segmentosDonut.map((seg) =>
                    seg.comprimento > 0 ? (
                      <circle
                        key={seg.classe}
                        cx="90"
                        cy="90"
                        r={raioDonut}
                        fill="none"
                        stroke={seg.cor}
                        strokeWidth="22"
                        strokeDasharray={`${seg.comprimento} ${circunferenciaDonut}`}
                        strokeDashoffset={seg.offset}
                        transform="rotate(-90 90 90)"
                        className="transition-all duration-300"
                      />
                    ) : null
                  )}
                  <text
                    x="90"
                    y="84"
                    textAnchor="middle"
                    fill="#f6f3ff"
                    fontSize="18"
                    fontWeight="bold"
                  >
                    {formatarNumero(analiseAbc.totalValorAnalisado)}
                  </text>
                  <text
                    x="90"
                    y="102"
                    textAnchor="middle"
                    fill="#b5a4d9"
                    fontSize="9.5"
                  >
                    {criterio === "RETIRADAS" ? "RETIRADAS" : "UTILIZADOS"}
                  </text>
                </svg>
              </div>

              <div className="space-y-1.5 text-xs">
                {classesLista.map((cl) => {
                  const r = analiseAbc.resumoClasses[cl];
                  return (
                    <div
                      key={cl}
                      className="flex items-center justify-between rounded-lg bg-[#140e22] px-3 py-1.5 border border-[#3a2961]"
                    >
                      <span className="flex items-center gap-2 font-semibold text-[#f6f3ff]">
                        <span
                          className="h-2.5 w-2.5 rounded-full"
                          style={{
                            backgroundColor: CORES_CLASSE[cl].corSolida,
                          }}
                        />
                        Classe {cl} ({r.quantidadeItens} it.)
                      </span>
                      <strong className="font-mono text-[#e9d5ff]">
                        {r.percentualDemanda.toFixed(1)}%
                      </strong>
                    </div>
                  );
                })}
              </div>
            </section>

            {/* Comparativo % de Materiais vs % de Demanda */}
            <section className="md:col-span-7 rounded-2xl bg-[#211738] border border-[#3a2961] p-4 sm:p-5 flex flex-col justify-between space-y-4">
              <div>
                <h4 className="text-sm font-bold text-[#f6f3ff] flex items-center gap-2">
                  <Layers className="h-4 w-4 text-[#c084fc]" />
                  Concentração de Consumo (% Catálogo × % Utilização)
                </h4>
                <p className="text-xs text-[#b5a4d9] mt-0.5">
                  Compara o peso de cada classe no cadastro total versus o
                  volume real requisitado pela operação.
                </p>
              </div>

              <div className="space-y-4">
                {classesLista.map((cl) => {
                  const r = analiseAbc.resumoClasses[cl];
                  const cor = CORES_CLASSE[cl];
                  return (
                    <div
                      key={cl}
                      className="rounded-xl bg-[#140e22] border border-[#3a2961] p-3 space-y-2"
                    >
                      <div className="flex items-center justify-between text-xs">
                        <strong style={{ color: cor.corClara }}>
                          {r.titulo}
                        </strong>
                        <span className="font-mono text-[11px] text-[#b5a4d9]">
                          {r.faixaReferencia}
                        </span>
                      </div>

                      {/* Barra 1: Participação na Demanda */}
                      <div className="space-y-1">
                        <div className="flex justify-between text-[11px]">
                          <span className="text-[#e9d5ff]">
                            Participação na Utilização
                          </span>
                          <strong className="font-mono text-white">
                            {r.percentualDemanda.toFixed(1)}%
                          </strong>
                        </div>
                        <div className="h-2 rounded-full bg-[#24193d] overflow-hidden">
                          <div
                            className="h-full rounded-full transition-all duration-300"
                            style={{
                              width: `${Math.min(100, r.percentualDemanda)}%`,
                              backgroundColor: cor.corSolida,
                            }}
                          />
                        </div>
                      </div>

                      {/* Barra 2: Fatia do Catálogo */}
                      <div className="space-y-1">
                        <div className="flex justify-between text-[11px]">
                          <span className="text-[#b5a4d9]">
                            Fatia de Itens no Catálogo ({r.quantidadeItens}/
                            {analiseAbc.totalMateriaisAnalisados})
                          </span>
                          <span className="font-mono text-[#b5a4d9]">
                            {r.percentualItensCatalogo.toFixed(1)}%
                          </span>
                        </div>
                        <div className="h-1.5 rounded-full bg-[#24193d] overflow-hidden">
                          <div
                            className="h-full rounded-full bg-[#7e6aa8] transition-all duration-300"
                            style={{
                              width: `${Math.min(100, r.percentualItensCatalogo)}%`,
                            }}
                          />
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          </div>
        </>
      )}

      {/* ==================== TABELA ANALÍTICA COMPLETA DA CURVA ABC ==================== */}
      <section className="rounded-2xl bg-[#211738] border border-[#3a2961] p-4 sm:p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 className="text-sm sm:text-base font-bold text-[#f6f3ff]">
              Relatório Detalhado da Curva ABC por Material
            </h4>
            <p className="text-xs text-[#b5a4d9]">
              Ordenado decrescentemente por{" "}
              {criterio === "RETIRADAS"
                ? "quantidade de retiradas"
                : "quantidade total utilizada"}
              .
            </p>
          </div>

          <label className="inline-flex items-center gap-2 text-xs text-[#b5a4d9] cursor-pointer">
            <input
              type="checkbox"
              checked={incluirSemUso}
              onChange={(e) => setIncluirSemUso(e.target.checked)}
              className="accent-[#7c3aed] rounded cursor-pointer"
            />
            <span>Exibir itens sem retirada no período</span>
          </label>
        </div>

        {analiseAbc.itens.length === 0 ? (
          <p className="text-xs text-[#b5a4d9] text-center py-6">
            Nenhum material encontrado para os filtros atuais.
          </p>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-[#3a2961]">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-[#160f29] text-[#b5a4d9] uppercase text-[10px] tracking-wider border-b border-[#3a2961]">
                  <th className="py-2.5 px-3">#</th>
                  <th className="py-2.5 px-3">Identificação do Material</th>
                  <th className="py-2.5 px-3 text-right">Qtd. Retiradas</th>
                  <th className="py-2.5 px-3 text-right">Total Utilizado</th>
                  <th className="py-2.5 px-3 text-right">% Individual</th>
                  <th className="py-2.5 px-3 text-right">% Acumulado</th>
                  <th className="py-2.5 px-3 text-center">Classe</th>
                  <th className="py-2.5 px-3 text-right">Estoque Base</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#3a2961] bg-[#140e22]">
                {analiseAbc.itens.map((item) => {
                  const cfgClasse = CORES_CLASSE[item.classe];
                  const cfgEstoque = STATUS_CONFIG[item.statusEstoque];

                  return (
                    <tr
                      key={item.bancoItemId}
                      className="hover:bg-[#1f1536] transition-colors"
                    >
                      <td className="py-2.5 px-3 font-mono text-[#b5a4d9]">
                        {item.posicao}º
                      </td>

                      <td className="py-2.5 px-3">
                        <button
                          type="button"
                          onClick={() => onAbrirBancoDireto(item.bancoItemId)}
                          className="text-left group cursor-pointer"
                        >
                          <span className="block font-bold text-[#f6f3ff] group-hover:text-[#d8b4fe]">
                            {item.nome}
                          </span>
                          <span className="font-mono text-[10px] text-[#b5a4d9]">
                            {item.codigoBanco}
                          </span>
                        </button>
                      </td>

                      <td className="py-2.5 px-3 text-right font-mono font-bold text-[#f6f3ff]">
                        {item.frequenciaTotal}
                      </td>

                      <td className="py-2.5 px-3 text-right font-mono text-[#e9d5ff]">
                        {formatarNumero(item.quantidadeUtilizada)}{" "}
                        <span className="text-[#b5a4d9]">{item.unidade}</span>
                      </td>

                      <td className="py-2.5 px-3 text-right">
                        <div className="inline-flex flex-col items-end gap-1 min-w-[68px]">
                          <span className="font-mono font-bold text-[#d8b4fe]">
                            {item.percentualIndividual.toFixed(1)}%
                          </span>
                          <div className="w-16 h-1.5 rounded-full bg-[#261a42] overflow-hidden">
                            <div
                              className="h-full rounded-full"
                              style={{
                                width: `${Math.min(100, item.percentualIndividual)}%`,
                                backgroundColor: cfgClasse.corSolida,
                              }}
                            />
                          </div>
                        </div>
                      </td>

                      <td className="py-2.5 px-3 text-right font-mono font-bold text-[#f472b6]">
                        {item.semMovimentacaoNoPeriodo
                          ? "—"
                          : `${item.percentualAcumulado.toFixed(1)}%`}
                      </td>

                      <td className="py-2.5 px-3 text-center">
                        <span
                          className={`inline-block font-extrabold px-2.5 py-0.5 rounded-md border text-[11px] ${cfgClasse.badgeBg} ${cfgClasse.badgeBorder} ${cfgClasse.badgeText}`}
                        >
                          Classe {item.classe}
                          {item.semMovimentacaoNoPeriodo ? " (0%)" : ""}
                        </span>
                      </td>

                      <td className="py-2.5 px-3 text-right whitespace-nowrap">
                        <span className="font-mono font-semibold text-[#f6f3ff] mr-1.5">
                          {formatarNumero(item.quantidadeEstoqueAtual)}{" "}
                          {item.unidade}
                        </span>
                        <span
                          className={`badge-status badge-${cfgEstoque.classe} scale-90 origin-right`}
                        >
                          {cfgEstoque.texto}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        <div className="flex items-start gap-2 text-[11px] text-[#b5a4d9] bg-[#140e22] rounded-xl p-3 border border-[#3a2961]">
          <Info className="h-4 w-4 text-[#c084fc] shrink-0 mt-0.5" />
          <p className="leading-relaxed">
            <strong>Como utilizar esta Curva ABC:</strong> Priorize negociações,
            contratos de fornecimento e estoque de segurança nos itens da{" "}
            <strong className="text-[#e9d5ff]">Classe A (~80% do giro)</strong>;
            mantenha reposições programadas na{" "}
            <strong className="text-[#fde68a]">Classe B (~15%)</strong> e evite
            compras excessivas na{" "}
            <strong className="text-[#bae6fd]">Classe C (~5%)</strong>.
          </p>
        </div>
      </section>
    </div>
  );
}
