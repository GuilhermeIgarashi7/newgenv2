"use client";

import React, { useMemo, useState } from "react";
import { apiFetch } from "@/lib/client-api";
import type {
  FuncaoConfirmarAlteracao,
  OperadorDetalhe,
  UsuarioSessao,
} from "@/types/estoque";
import {
  Ban,
  CheckCircle2,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  LogOut,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  UserCheck,
  UserPlus,
  Users,
} from "lucide-react";

interface AbaUsuariosProps {
  operadores: OperadorDetalhe[];
  usuarioLogado: UsuarioSessao;
  confirmarAlteracao: FuncaoConfirmarAlteracao;
  onLogout: () => Promise<void>;
  onRecarregarOperadores: () => Promise<void>;
  onNotificar: (msg: string, tipo?: "sucesso" | "erro") => void;
}

function avaliarForcaSenha(senha: string): {
  pontos: number;
  rotulo: string;
  corBarra: string;
} {
  if (!senha) {
    return { pontos: 0, rotulo: "Digite uma senha", corBarra: "#3a2961" };
  }
  let p = 0;
  if (senha.length >= 6) p += 1;
  if (senha.length >= 10) p += 1;
  if (/[A-Z]/.test(senha) && /[a-z]/.test(senha)) p += 1;
  if (/\d/.test(senha) && /[^A-Za-z0-9]/.test(senha)) p += 1;

  if (p <= 1) return { pontos: 25, rotulo: "Básica", corBarra: "#fb7185" };
  if (p === 2) return { pontos: 50, rotulo: "Moderada", corBarra: "#fbbf24" };
  if (p === 3) return { pontos: 75, rotulo: "Forte", corBarra: "#a855f7" };
  return { pontos: 100, rotulo: "Muito Forte (Recomendada)", corBarra: "#34d399" };
}

function gerarSenhaForteAleatoria(): string {
  const maiusculas = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  const minusculas = "abcdefghijkmnopqrstuvwxyz";
  const digitos = "23456789";
  const simbolos = "@#$%&*!?";
  const todos = maiusculas + minusculas + digitos + simbolos;

  const bytes = new Uint32Array(14);
  globalThis.crypto.getRandomValues(bytes);

  const caracteres = [
    maiusculas[bytes[0] % maiusculas.length],
    minusculas[bytes[1] % minusculas.length],
    digitos[bytes[2] % digitos.length],
    simbolos[bytes[3] % simbolos.length],
  ];

  for (let i = 4; i < 14; i++) {
    caracteres.push(todos[bytes[i] % todos.length]);
  }

  // Embaralha com CSPRNG
  for (let i = caracteres.length - 1; i > 0; i--) {
    const j = bytes[i] % (i + 1);
    const tmp = caracteres[i];
    caracteres[i] = caracteres[j];
    caracteres[j] = tmp;
  }

  return caracteres.join("");
}

function ehContaRaizAdmSenai(nome: string): boolean {
  return (
    nome
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .trim()
      .toUpperCase() === "ADM SENAI"
  );
}

export default function AbaUsuarios({
  operadores,
  usuarioLogado,
  confirmarAlteracao,
  onLogout,
  onRecarregarOperadores,
  onNotificar,
}: AbaUsuariosProps) {
  const [nomeNovo, setNomeNovo] = useState("");
  const [senhaNovaConta, setSenhaNovaConta] = useState("");
  const [mostrarSenhaNovaConta, setMostrarSenhaNovaConta] = useState(false);
  const [cargoNovo, setCargoNovo] = useState("Operador");
  const [novoEhAdmin, setNovoEhAdmin] = useState(false);

  // Alteração da própria senha
  const [alterandoMinhaSenha, setAlterandoMinhaSenha] = useState(false);
  const [minhaSenhaAtual, setMinhaSenhaAtual] = useState("");
  const [minhaNovaSenha, setMinhaNovaSenha] = useState("");

  // Redefinição de senha de terceiro (exclusivo ADM SENAI)
  const [usuarioRedefinindo, setUsuarioRedefinindo] =
    useState<OperadorDetalhe | null>(null);
  const [senhaRedefinicao, setSenhaRedefinicao] = useState("");

  const forcaNovaConta = useMemo(
    () => avaliarForcaSenha(senhaNovaConta),
    [senhaNovaConta]
  );

  const handleGerarSenhaForte = () => {
    const gerada = gerarSenhaForteAleatoria();
    setSenhaNovaConta(gerada);
    setMostrarSenhaNovaConta(true);
  };

  const copiarTexto = async (texto: string) => {
    try {
      await navigator.clipboard.writeText(texto);
      onNotificar("Senha copiada para a área de transferência!");
    } catch {
      onNotificar("Não foi possível copiar automaticamente.", "erro");
    }
  };

  const handleCadastrarOperador = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!usuarioLogado.isAdmin) {
      onNotificar(
        "Apenas o ADM SENAI possui permissão para criar novos usuários.",
        "erro"
      );
      return;
    }

    const nomeLimpo = nomeNovo.trim();
    if (!nomeLimpo) {
      onNotificar("Informe o nome do novo usuário.", "erro");
      return;
    }
    if (senhaNovaConta.length < 6) {
      onNotificar(
        "Por segurança, a senha deve ter no mínimo 6 caracteres.",
        "erro"
      );
      return;
    }

    const confirmado = await confirmarAlteracao({
      categoriaOperacao: "CRIAÇÃO DE USUÁRIO (ADM SENAI)",
      tituloAcao: `Autorizar criação do usuário "${nomeLimpo}"`,
      descricao:
        "A senha será derivada com Pepper HMAC-SHA-512 + PBKDF2-SHA-512 (100.000 iterações) e cifrada com AES-256-GCM.",
      textoBotaoConfirmar: "Criar Usuário Criptografado",
      variante: "roxo",
      resumoDados: [
        { rotulo: "Nome de Login", valor: nomeLimpo },
        { rotulo: "Cargo / Setor", valor: cargoNovo.trim() || "Operador" },
        {
          rotulo: "Nível de Permissão",
          valor: novoEhAdmin
            ? "Administrador (pode gerir usuários)"
            : "Operador Padrão",
        },
        { rotulo: "Autorizado por", valor: usuarioLogado.nome },
      ],
    });

    if (!confirmado) return;

    const resp = await apiFetch("/api/operadores", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        nome: nomeLimpo,
        senha: senhaNovaConta,
        cargo: cargoNovo.trim() || "Operador",
        isAdmin: novoEhAdmin,
      }),
    });

    const json = await resp.json();
    if (!resp.ok) {
      onNotificar(json.error || "Erro ao cadastrar usuário.", "erro");
      return;
    }

    setNomeNovo("");
    setSenhaNovaConta("");
    setNovoEhAdmin(false);
    await onRecarregarOperadores();
    onNotificar(`Usuário "${nomeLimpo}" criado com criptografia AES-256-GCM!`);
  };

  const handleSalvarMinhaNovaSenha = async (e: React.FormEvent) => {
    e.preventDefault();
    if (minhaNovaSenha.length < 6) {
      onNotificar(
        "A nova senha deve ter no mínimo 6 caracteres.",
        "erro"
      );
      return;
    }

    const resp = await apiFetch("/api/operadores", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: usuarioLogado.id,
        senhaAtual: minhaSenhaAtual,
        novaSenha: minhaNovaSenha,
      }),
    });

    const json = await resp.json();
    if (!resp.ok) {
      onNotificar(json.error || "Erro ao alterar senha.", "erro");
      return;
    }

    setMinhaSenhaAtual("");
    setMinhaNovaSenha("");
    setAlterandoMinhaSenha(false);
    onNotificar("Sua senha criptografada foi atualizada com sucesso!");
  };

  const handleAlternarStatusAtivo = async (op: OperadorDetalhe) => {
    const novoAtivo = !op.ativo;
    const confirmado = await confirmarAlteracao({
      categoriaOperacao: "GESTÃO DE ACESSO (ADM SENAI)",
      tituloAcao: `${novoAtivo ? "Reativar" : "Bloquear"} acesso de "${op.nome}"`,
      descricao: novoAtivo
        ? "Restaura o acesso deste usuário ao sistema NewGenST."
        : "Bloqueia imediatamente novos logins e operações deste usuário.",
      textoBotaoConfirmar: novoAtivo ? "Reativar Usuário" : "Bloquear Usuário",
      variante: novoAtivo ? "roxo" : "vermelho",
      resumoDados: [
        { rotulo: "Usuário", valor: `${op.nome} (${op.codigoAcesso})` },
        { rotulo: "Novo Status", valor: novoAtivo ? "Ativo" : "Bloqueado" },
      ],
    });

    if (!confirmado) return;

    const resp = await apiFetch("/api/operadores", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: op.id,
        ativo: novoAtivo,
      }),
    });

    const json = await resp.json();
    if (!resp.ok) {
      onNotificar(json.error || "Erro ao atualizar status.", "erro");
      return;
    }

    await onRecarregarOperadores();
    onNotificar(
      `Acesso de "${op.nome}" ${novoAtivo ? "reativado" : "bloqueado"}.`
    );
  };

  const handleConfirmarRedefinicaoSenha = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!usuarioRedefinindo) return;
    if (senhaRedefinicao.length < 6) {
      onNotificar("A nova senha deve ter no mínimo 6 caracteres.", "erro");
      return;
    }

    const resp = await apiFetch("/api/operadores", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: usuarioRedefinindo.id,
        novaSenha: senhaRedefinicao,
      }),
    });

    const json = await resp.json();
    if (!resp.ok) {
      onNotificar(json.error || "Erro ao redefinir senha.", "erro");
      return;
    }

    const nomeAlvo = usuarioRedefinindo.nome;
    setUsuarioRedefinindo(null);
    setSenhaRedefinicao("");
    onNotificar(`Senha de "${nomeAlvo}" redefinida com sucesso!`);
  };

  return (
    <div className="space-y-4">
      {/* Cartão da Sessão Autenticada */}
      <section className="rounded-2xl bg-gradient-to-br from-[#2f1d56] to-[#1e1336] border border-[#c084fc]/60 p-4 sm:p-5 space-y-3 shadow-lg">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="h-12 w-12 rounded-2xl bg-[#7c3aed] text-white flex items-center justify-center shadow-md">
              <ShieldCheck className="h-6 w-6" />
            </span>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[10px] font-mono uppercase tracking-wider text-[#d8b4fe] font-bold">
                  {usuarioLogado.isAdmin
                    ? "ADMINISTRADOR COM PERMISSÃO TOTAL"
                    : "OPERADOR AUTENTICADO"}
                </span>
                {usuarioLogado.isAdmin && (
                  <span className="px-2 py-0.5 rounded-full bg-[#fbbf24]/20 border border-[#fbbf24]/50 text-[10px] font-extrabold text-[#fde68a]">
                    ADM
                  </span>
                )}
              </div>
              <h2 className="text-lg font-bold text-white">
                {usuarioLogado.nome}
              </h2>
              <p className="text-xs text-[#e9d5ff]/85">
                {usuarioLogado.cargo} · Código {usuarioLogado.codigoAcesso}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setAlterandoMinhaSenha((v) => !v)}
              className="px-3 py-2 rounded-xl bg-[#2a1e47] hover:bg-[#38285c] border border-[#4c357d] text-xs font-semibold text-[#e9d5ff] inline-flex items-center gap-1.5 cursor-pointer"
            >
              <KeyRound className="h-3.5 w-3.5 text-[#c084fc]" />
              <span>Alterar Senha</span>
            </button>

            <button
              type="button"
              onClick={onLogout}
              className="px-3.5 py-2 rounded-xl bg-[#9f1239] hover:bg-[#be123c] text-xs font-bold text-white inline-flex items-center gap-1.5 cursor-pointer"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>Trocar Usuário / Sair</span>
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#d8b4fe] bg-[#140e22]/75 rounded-xl px-3.5 py-2.5 border border-[#3a2961]">
          <span>
            Responsável automático pelas retiradas nesta sessão:{" "}
            <strong className="text-white">{usuarioLogado.nome}</strong>
          </span>
          <span className="font-mono text-[10px] text-[#c084fc] inline-flex items-center gap-1">
            <Lock className="h-3 w-3" />
            AES-256-GCM + PBKDF2-SHA-512
          </span>
        </div>

        {alterandoMinhaSenha && (
          <form
            onSubmit={handleSalvarMinhaNovaSenha}
            className="rounded-xl bg-[#140e22] border border-[#4c357d] p-3.5 space-y-3"
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {!usuarioLogado.isAdmin && (
                <div>
                  <label className="block text-[11px] uppercase tracking-wider text-[#b5a4d9] mb-1">
                    Senha atual *
                  </label>
                  <div className="campo-estoque">
                    <input
                      type="password"
                      required
                      value={minhaSenhaAtual}
                      onChange={(e) => setMinhaSenhaAtual(e.target.value)}
                      placeholder="Confirme sua senha atual"
                    />
                  </div>
                </div>
              )}

              <div className={usuarioLogado.isAdmin ? "sm:col-span-2" : ""}>
                <label className="block text-[11px] uppercase tracking-wider text-[#b5a4d9] mb-1">
                  Nova senha para {usuarioLogado.nome} (mín. 6 caracteres) *
                </label>
                <div className="campo-estoque">
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={minhaNovaSenha}
                    onChange={(e) => setMinhaNovaSenha(e.target.value)}
                    placeholder="Digite a nova senha forte"
                  />
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setAlterandoMinhaSenha(false)}
                className="px-3.5 py-2 rounded-xl bg-[#38285c] text-xs font-semibold text-white cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-[#7c3aed] hover:bg-[#8b5cf6] text-xs font-bold text-white cursor-pointer"
              >
                Salvar Nova Senha
              </button>
            </div>
          </form>
        )}
      </section>

      {/* PAINEL DE CRIAÇÃO DE USUÁRIOS — EXCLUSIVO PARA ADM SENAI */}
      {usuarioLogado.isAdmin ? (
        <form
          onSubmit={handleCadastrarOperador}
          className="rounded-2xl bg-[#211738] border border-[#4c357d] p-4 sm:p-5 space-y-4 shadow-md"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm sm:text-base font-bold text-[#f6f3ff] flex items-center gap-2">
                <UserPlus className="h-4 w-4 text-[#c084fc]" />
                Cadastrar Novo Usuário (Permissão Exclusiva ADM SENAI)
              </h3>
              <p className="text-xs text-[#b5a4d9]">
                Crie contas individuais para cada colaborador com senha
                criptografada em cofre AES-256-GCM.
              </p>
            </div>

            <button
              type="button"
              onClick={handleGerarSenhaForte}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#2f1e56] hover:bg-[#3f2973] border border-[#c084fc]/45 text-xs font-bold text-[#e9d5ff] cursor-pointer"
            >
              <Sparkles className="h-3.5 w-3.5 text-[#fbbf24]" />
              <span>Gerar Senha Forte</span>
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] uppercase tracking-wider text-[#b5a4d9] mb-1">
                Nome do usuário *
              </label>
              <div className="campo-estoque">
                <input
                  type="text"
                  required
                  value={nomeNovo}
                  onChange={(e) => setNomeNovo(e.target.value)}
                  placeholder="Ex.: Juliana Costa"
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] uppercase tracking-wider text-[#b5a4d9] mb-1">
                Cargo / Setor
              </label>
              <div className="campo-estoque">
                <input
                  type="text"
                  value={cargoNovo}
                  onChange={(e) => setCargoNovo(e.target.value)}
                  placeholder="Ex.: Instrutor SENAI / Almoxarifado"
                />
              </div>
            </div>
          </div>

          <div className="space-y-2">
            <label className="block text-[11px] uppercase tracking-wider text-[#b5a4d9]">
              Senha de acesso (mínimo 6 caracteres) *
            </label>
            <div className="flex gap-2">
              <div className="campo-estoque flex-1 flex items-center gap-2">
                <KeyRound className="h-4 w-4 text-[#c084fc] shrink-0" />
                <input
                  type={mostrarSenhaNovaConta ? "text" : "password"}
                  required
                  minLength={6}
                  value={senhaNovaConta}
                  onChange={(e) => setSenhaNovaConta(e.target.value)}
                  placeholder="Digite ou clique em Gerar Senha Forte"
                />
                <button
                  type="button"
                  onClick={() => setMostrarSenhaNovaConta((v) => !v)}
                  className="text-[#b5a4d9] hover:text-white cursor-pointer"
                  title="Mostrar/ocultar senha"
                >
                  {mostrarSenhaNovaConta ? (
                    <EyeOff className="h-4 w-4" />
                  ) : (
                    <Eye className="h-4 w-4" />
                  )}
                </button>
              </div>

              {senhaNovaConta && (
                <button
                  type="button"
                  onClick={() => copiarTexto(senhaNovaConta)}
                  className="px-3 rounded-xl bg-[#2a1e47] hover:bg-[#38285c] border border-[#493478] text-xs font-semibold text-[#e9d5ff] inline-flex items-center gap-1.5 cursor-pointer"
                  title="Copiar senha"
                >
                  <Copy className="h-3.5 w-3.5 text-[#c084fc]" />
                  <span className="hidden sm:inline">Copiar</span>
                </button>
              )}
            </div>

            {/* Medidor de força criptográfica */}
            <div className="space-y-1">
              <div className="h-1.5 w-full rounded-full bg-[#140e22] overflow-hidden">
                <div
                  className="h-full rounded-full transition-all duration-300"
                  style={{
                    width: `${forcaNovaConta.pontos}%`,
                    backgroundColor: forcaNovaConta.corBarra,
                  }}
                />
              </div>
              <span className="block text-[11px] text-[#b5a4d9]">
                Força da senha:{" "}
                <strong style={{ color: forcaNovaConta.corBarra }}>
                  {forcaNovaConta.rotulo}
                </strong>
              </span>
            </div>
          </div>

          <label className="flex items-center justify-between gap-3 rounded-xl bg-[#140e22] border border-[#3a2961] p-3 cursor-pointer">
            <div>
              <strong className="block text-xs text-[#f6f3ff]">
                Conceder permissão de Administrador
              </strong>
              <span className="text-[11px] text-[#b5a4d9]">
                Ative apenas se este usuário também puder cadastrar e gerenciar
                outros usuários.
              </span>
            </div>
            <input
              type="checkbox"
              checked={novoEhAdmin}
              onChange={(e) => setNovoEhAdmin(e.target.checked)}
              className="h-4 w-4 accent-[#7c3aed] cursor-pointer"
            />
          </label>

          <button
            type="submit"
            className="w-full sm:w-auto px-5 py-3 rounded-xl bg-[#7c3aed] hover:bg-[#8b5cf6] shadow-md shadow-[#7c3aed]/25 text-sm font-bold text-white cursor-pointer"
          >
            + Criar Conta de Usuário
          </button>
        </form>
      ) : (
        <div className="rounded-2xl bg-[#211738] border border-[#3a2961] p-4 flex items-start gap-3">
          <ShieldAlert className="h-5 w-5 text-[#fbbf24] shrink-0 mt-0.5" />
          <div className="space-y-1 text-xs">
            <strong className="block text-sm text-[#f6f3ff]">
              Criação de Usuários Restrita ao ADM SENAI
            </strong>
            <p className="text-[#b5a4d9] leading-relaxed">
              Para garantir a rastreabilidade e a segurança do estoque, somente
              a conta administrativa{" "}
              <strong className="text-[#e9d5ff]">ADM SENAI</strong> tem
              permissão para criar novas contas, redefinir acessos ou bloquear
              operadores.
            </p>
          </div>
        </div>
      )}

      {/* Lista de usuários registrados */}
      <div className="space-y-2.5">
        <h3 className="text-sm font-bold text-[#f6f3ff] flex items-center gap-2 px-1">
          <Users className="h-4 w-4 text-[#c084fc]" />
          Usuários Credenciados no NewGenST ({operadores.length})
        </h3>

        {operadores.map((op) => {
          const ehAtual = op.id === usuarioLogado.id;
          const ehAdmRaiz = ehContaRaizAdmSenai(op.nome);

          return (
            <div
              key={op.id}
              className={`rounded-2xl border p-4 flex flex-wrap items-center justify-between gap-3 transition-colors ${
                !op.ativo
                  ? "bg-[#1a112b]/60 border-[#9f1239]/50 opacity-75"
                  : ehAtual
                    ? "bg-[#311d59] border-[#c084fc]"
                    : "bg-[#211738] border-[#3a2961]"
              }`}
            >
              <div className="flex items-center gap-3 min-w-0">
                <span className="h-10 w-10 rounded-xl bg-[#2a1e47] border border-[#493478] flex items-center justify-center text-[#d8b4fe] shrink-0">
                  <UserCheck className="h-5 w-5" />
                </span>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <strong className="text-sm text-[#f6f3ff] truncate">
                      {op.nome}
                    </strong>
                    <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-[#2a1e47] text-[#d8b4fe]">
                      {op.codigoAcesso}
                    </span>
                    {op.isAdmin && (
                      <span className="text-[10px] font-extrabold px-2 py-0.5 rounded bg-[#fbbf24]/20 border border-[#fbbf24]/45 text-[#fde68a]">
                        ADM
                      </span>
                    )}
                    {!op.ativo && (
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-[#9f1239]/30 text-[#fb7185]">
                        BLOQUEADO
                      </span>
                    )}
                  </div>
                  <span className="text-xs text-[#b5a4d9]">{op.cargo}</span>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {ehAtual && (
                  <span className="inline-flex items-center gap-1 text-xs font-bold text-[#d8b4fe] mr-1">
                    <CheckCircle2 className="h-4 w-4" />
                    Logado agora
                  </span>
                )}

                {usuarioLogado.isAdmin && !ehAtual && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setUsuarioRedefinindo(op);
                        setSenhaRedefinicao("");
                      }}
                      className="px-2.5 py-1.5 rounded-lg bg-[#2a1e47] hover:bg-[#38285c] border border-[#493478] text-xs font-semibold text-[#e9d5ff] inline-flex items-center gap-1 cursor-pointer"
                      title="Redefinir senha deste usuário"
                    >
                      <KeyRound className="h-3.5 w-3.5 text-[#c084fc]" />
                      <span>Senha</span>
                    </button>

                    {!ehAdmRaiz && (
                      <button
                        type="button"
                        onClick={() => handleAlternarStatusAtivo(op)}
                        className={`px-2.5 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1 cursor-pointer ${
                          op.ativo
                            ? "bg-[#9f1239]/80 hover:bg-[#be123c] text-white"
                            : "bg-[#7c3aed] hover:bg-[#8b5cf6] text-white"
                        }`}
                      >
                        <Ban className="h-3.5 w-3.5" />
                        <span>{op.ativo ? "Bloquear" : "Reativar"}</span>
                      </button>
                    )}
                  </>
                )}

                {!usuarioLogado.isAdmin && !ehAtual && (
                  <span className="text-[11px] text-[#b5a4d9] font-mono inline-flex items-center gap-1">
                    <Lock className="h-3 w-3 text-[#c084fc]" />
                    Criptografado
                  </span>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Modal de Redefinição de Senha pelo ADM SENAI */}
      {usuarioRedefinindo && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#090510]/80 backdrop-blur-xs p-0 sm:p-4">
          <form
            onSubmit={handleConfirmarRedefinicaoSenha}
            className="w-full max-w-md rounded-t-2xl sm:rounded-2xl bg-[#211738] border border-[#4c357d] p-5 space-y-4 shadow-2xl"
          >
            <div>
              <span className="text-[10px] font-mono uppercase tracking-wider text-[#c084fc] font-bold">
                AÇÃO ADMINISTRATIVA · ADM SENAI
              </span>
              <h4 className="text-base font-bold text-[#f6f3ff] mt-0.5">
                Redefinir Senha de {usuarioRedefinindo.nome}
              </h4>
              <p className="text-xs text-[#b5a4d9]">
                A nova senha substituirá a anterior usando criptografia
                PBKDF2-SHA-512 + AES-256-GCM.
              </p>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-[11px] uppercase tracking-wider text-[#b5a4d9]">
                  Nova Senha (mín. 6 caracteres) *
                </label>
                <button
                  type="button"
                  onClick={() => setSenhaRedefinicao(gerarSenhaForteAleatoria())}
                  className="text-[11px] font-bold text-[#d8b4fe] hover:underline cursor-pointer"
                >
                  ⚡ Gerar automática
                </button>
              </div>
              <div className="campo-estoque">
                <input
                  type="text"
                  required
                  minLength={6}
                  value={senhaRedefinicao}
                  onChange={(e) => setSenhaRedefinicao(e.target.value)}
                  placeholder="Informe a nova senha"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => setUsuarioRedefinindo(null)}
                className="rounded-xl bg-[#38285c] hover:bg-[#493478] text-white py-3 text-sm font-semibold cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="rounded-xl bg-[#7c3aed] hover:bg-[#8b5cf6] text-white py-3 text-sm font-bold cursor-pointer"
              >
                Salvar Nova Senha
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
