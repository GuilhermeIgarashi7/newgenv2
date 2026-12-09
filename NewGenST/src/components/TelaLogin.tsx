"use client";

import React, { useState } from "react";
import type { UsuarioSessao } from "@/types/estoque";
import {
  salvarTokenSessaoCliente,
  salvarUsuarioSessaoCliente,
} from "@/lib/client-api";
import {
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  ShieldCheck,
  User,
} from "lucide-react";

interface TelaLoginProps {
  onAutenticado: (usuario: UsuarioSessao, token?: string) => void;
  avisoBancoInicial?: string | null;
}

export default function TelaLogin({
  onAutenticado,
  avisoBancoInicial,
}: TelaLoginProps) {
  const [nome, setNome] = useState("");
  const [senha, setSenha] = useState("");
  const [mostrarSenha, setMostrarSenha] = useState(false);
  const [carregando, setCarregando] = useState(false);
  const [erro, setErro] = useState("");

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErro("");

    if (!nome.trim() || !senha) {
      setErro("Preencha o nome de usuário e a senha.");
      return;
    }

    setCarregando(true);
    try {
      const resp = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ nome: nome.trim(), senha }),
      });

      const json = await resp.json();
      if (!resp.ok) {
        setErro(json.error || "Não foi possível autenticar.");
        return;
      }

      if (json.token) {
        salvarTokenSessaoCliente(json.token);
      }
      if (json.usuario) {
        salvarUsuarioSessaoCliente(json.usuario);
      }
      onAutenticado(json.usuario, json.token);
    } catch {
      setErro("Falha de comunicação com o servidor.");
    } finally {
      setCarregando(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#120d1d] text-[#f6f3ff] flex flex-col items-center justify-center p-4 relative overflow-hidden">
      {/* Brilho decorativo de fundo */}
      <div className="pointer-events-none absolute -top-28 left-1/2 -translate-x-1/2 h-72 w-72 rounded-full bg-[#7c3aed]/25 blur-3xl" />

      <div className="w-full max-w-md space-y-5 relative z-10">
        {/* Identidade NewGenST */}
        <div className="text-center space-y-2">
          <div className="mx-auto h-14 w-14 rounded-2xl bg-gradient-to-br from-[#7c3aed] to-[#5b21b6] shadow-lg shadow-[#7c3aed]/35 flex items-center justify-center text-2xl">
            📦
          </div>
          <h1 className="text-2xl font-extrabold tracking-wide bg-gradient-to-r from-[#ffffff] via-[#e9d5ff] to-[#c084fc] bg-clip-text text-transparent">
            NewGenST
          </h1>
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#211738] border border-[#4c357d] text-[10px] font-mono uppercase tracking-wider text-[#d8b4fe]">
            <Lock className="h-3 w-3 text-[#c084fc]" />
            Criptografia AES-256-GCM · PBKDF2-SHA-512
          </div>
        </div>

        {/* Card de Login Protegido */}
        <div className="rounded-2xl bg-[#211738] border border-[#3a2961] p-5 sm:p-6 shadow-2xl space-y-4">
          <div className="space-y-1">
            <h2 className="text-base font-bold text-[#f6f3ff]">
              Acesso Autenticado ao Sistema
            </h2>
            <p className="text-xs text-[#b5a4d9] leading-relaxed">
              Entre com suas credenciais. Toda retirada de material ou
              dispositivo ficará vinculada ao seu usuário autenticado.
            </p>
          </div>

          {avisoBancoInicial && !erro && (
            <div className="rounded-xl bg-[#332018] border border-[#fbbf24]/50 px-3.5 py-2.5 text-xs font-medium text-[#fde68a] leading-relaxed">
              <strong className="block font-bold mb-0.5">
                ⚠ Atenção na configuração do banco:
              </strong>
              {avisoBancoInicial}
            </div>
          )}

          {erro && (
            <div className="rounded-xl bg-[#381328] border border-[#fb7185]/50 px-3.5 py-2.5 text-xs font-semibold text-[#fecdd3] leading-relaxed">
              {erro}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-3.5">
            <div>
              <label
                htmlFor="inputLoginNome"
                className="block text-[11px] uppercase tracking-wider text-[#b5a4d9] mb-1.5"
              >
                Usuário ou código de acesso *
              </label>
              <div className="campo-estoque flex items-center gap-2.5">
                <User className="h-4 w-4 text-[#c084fc] shrink-0" />
                <input
                  id="inputLoginNome"
                  type="text"
                  autoFocus
                  required
                  autoComplete="username"
                  value={nome}
                  onChange={(e) => setNome(e.target.value)}
                  placeholder="Ex.: ADM SENAI ou nome do operador"
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="inputLoginSenha"
                className="block text-[11px] uppercase tracking-wider text-[#b5a4d9] mb-1.5"
              >
                Senha *
              </label>
              <div className="campo-estoque flex items-center gap-2.5">
                <KeyRound className="h-4 w-4 text-[#c084fc] shrink-0" />
                <input
                  id="inputLoginSenha"
                  type={mostrarSenha ? "text" : "password"}
                  required
                  autoComplete="current-password"
                  value={senha}
                  onChange={(e) => setSenha(e.target.value)}
                  placeholder="Digite sua senha criptografada"
                />
                <button
                  type="button"
                  onClick={() => setMostrarSenha((v) => !v)}
                  className="text-[#b5a4d9] hover:text-white cursor-pointer"
                  title={mostrarSenha ? "Ocultar senha" : "Mostrar senha"}
                >
                  {mostrarSenha ? (
                    <EyeOff className="h-4 w-4" />
                  ) : (
                    <Eye className="h-4 w-4" />
                  )}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={carregando}
              className="w-full rounded-xl bg-[#7c3aed] hover:bg-[#8b5cf6] disabled:opacity-60 shadow-lg shadow-[#7c3aed]/25 text-white font-bold py-3.5 px-4 text-sm flex items-center justify-center gap-2 cursor-pointer transition-colors mt-2"
            >
              <ShieldCheck className="h-4 w-4" />
              <span>
                {carregando ? "Verificando criptografia..." : "Entrar no NewGenST"}
              </span>
            </button>
          </form>

          <div className="pt-3 border-t border-[#3a2961] flex items-start gap-2.5 text-[11px] text-[#b5a4d9] leading-relaxed">
            <Lock className="h-4 w-4 text-[#c084fc] shrink-0 mt-0.5" />
            <span>
              O auto-cadastro público está bloqueado por segurança. Novos
              usuários somente podem ser criados pela conta administrativa{" "}
              <strong className="text-[#e9d5ff]">ADM SENAI</strong>.
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
