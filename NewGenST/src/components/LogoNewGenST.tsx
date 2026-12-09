"use client";

import React, { useId } from "react";

interface LogoNewGenSTProps {
  variante?: "completa" | "cabecalho" | "icone";
  tema?: "escuro" | "claro";
  className?: string;
}

/**
 * Logo vetorial oficial do NewGenST — Controle de Estoque Inteligente.
 * Reproduz fielmente o cubo isométrico 3D "NG" emoldurado pelas cantoneiras de leitura
 * de código de barras, tipografia NewGenST em degradê roxo/azul e barra tecnológica inclinada.
 */
export default function LogoNewGenST({
  variante = "completa",
  tema = "escuro",
  className = "",
}: LogoNewGenSTProps) {
  const rawId = useId();
  const uid = rawId.replace(/[^a-zA-Z0-9]/g, "");

  const idGradTopo = `ngTop_${uid}`;
  const idGradEsq = `ngLeft_${uid}`;
  const idGradSombra = `ngShadow_${uid}`;
  const idGradDir = `ngRight_${uid}`;
  const idGradDirEscuro = `ngRightDark_${uid}`;
  const idBracketEsq = `ngBrkL_${uid}`;
  const idBracketDir = `ngBrkR_${uid}`;
  const idBarra = `ngBar_${uid}`;

  // Símbolo Isométrico 3D (Cubo NG + Cantoneiras Scanner)
  const SimboloCuboSvg = ({ tamanhoClasses }: { tamanhoClasses: string }) => (
    <svg
      viewBox="0 0 200 200"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={`${tamanhoClasses} shrink-0 select-none`}
      aria-hidden="true"
    >
      <defs>
        {/* Degradê Face Superior (Roxo Neon -> Azul Elétrico) */}
        <linearGradient id={idGradTopo} x1="40" y1="62" x2="160" y2="62" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#d946ef" />
          <stop offset="45%" stopColor="#7c3aed" />
          <stop offset="100%" stopColor="#0088ff" />
        </linearGradient>

        {/* Degradê Face Esquerda "N" (Magenta/Violeta Vibrante) */}
        <linearGradient id={idGradEsq} x1="38" y1="68" x2="96" y2="170" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#e849f7" />
          <stop offset="45%" stopColor="#8b3dff" />
          <stop offset="100%" stopColor="#4c1d95" />
        </linearGradient>

        {/* Sombra Interna 3D do Arco "N" */}
        <linearGradient id={idGradSombra} x1="56" y1="95" x2="79" y2="162" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#2e1065" />
          <stop offset="100%" stopColor="#090418" />
        </linearGradient>

        {/* Degradê Face Direita "G" (Azul Royal -> Ciano Vibrante) */}
        <linearGradient id={idGradDir} x1="103" y1="101" x2="163" y2="136" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#1e3a8a" />
          <stop offset="48%" stopColor="#2563eb" />
          <stop offset="100%" stopColor="#009dff" />
        </linearGradient>

        {/* Coluna Interna Esquerda da Face "G" */}
        <linearGradient id={idGradDirEscuro} x1="103" y1="98" x2="120" y2="150" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#312e81" />
          <stop offset="100%" stopColor="#0f172a" />
        </linearGradient>

        {/* Cantoneiras Esquerdas (Roxo) */}
        <linearGradient id={idBracketEsq} x1="16" y1="16" x2="54" y2="184" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#a855f7" />
          <stop offset="100%" stopColor="#6d28d9" />
        </linearGradient>

        {/* Cantoneiras Direitas (Azul) */}
        <linearGradient id={idBracketDir} x1="146" y1="16" x2="184" y2="184" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#2563eb" />
          <stop offset="100%" stopColor="#0066ff" />
        </linearGradient>
      </defs>

      {/* Cantoneiras Scanner Superiores e Inferiores */}
      <path
        d="M 18 58 L 18 28 Q 18 18 28 18 L 54 18"
        stroke={`url(#${idBracketEsq})`}
        strokeWidth="10"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M 18 142 L 18 172 Q 18 182 28 182 L 54 182"
        stroke={`url(#${idBracketEsq})`}
        strokeWidth="10"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M 146 18 L 172 18 Q 182 18 182 28 L 182 58"
        stroke={`url(#${idBracketDir})`}
        strokeWidth="10"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M 146 182 L 172 182 Q 182 182 182 172 L 182 142"
        stroke={`url(#${idBracketDir})`}
        strokeWidth="10"
        strokeLinecap="round"
        strokeLinejoin="round"
      />

      {/* FACE SUPERIOR DO CUBO (Losango Isométrico Vazado) */}
      <path
        fillRule="evenodd"
        clipRule="evenodd"
        d="M 100 27 L 159.5 61.5 L 100 96 L 40.5 61.5 Z M 100 45.5 L 128 61.5 L 100 77.5 L 72 61.5 Z"
        fill={`url(#${idGradTopo})`}
      />

      {/* FACE ESQUERDA DO CUBO — Letra "N" Isométrica com Relevo 3D */}
      {/* Parede interna escura 3D do pilar direito */}
      <polygon
        points="62,99 79,108.8 79,160.2 62,135"
        fill={`url(#${idGradSombra})`}
      />
      {/* Face frontal do "N" */}
      <polygon
        points="38.5,67.5 96.5,101 96.5,170.5 79,160.2 79,108.8 56,95.5 56,146.9 38.5,136.8"
        fill={`url(#${idGradEsq})`}
      />

      {/* FACE DIREITA DO CUBO — Letra "G" Isométrica */}
      {/* Haste vertical esquerda com destaque de profundidade */}
      <polygon
        points="103.5,101 119.5,91.8 119.5,136.2 103.5,145.4"
        fill={`url(#${idGradDirEscuro})`}
      />
      {/* Corpo contínuo do "G" isométrico */}
      <path
        d="M 103.5 101
           L 161.5 67.5
           L 161.5 136.8
           L 103.5 170.5
           L 103.5 153
           L 145.5 128.7
           L 145.5 95.8
           L 119.5 110.8
           L 119.5 136.2
           L 103.5 145.4
           Z"
        fill={`url(#${idGradDir})`}
      />
    </svg>
  );

  if (variante === "icone") {
    return <SimboloCuboSvg tamanhoClasses={className || "h-10 w-10"} />;
  }

  const corTextoPrincipal =
    tema === "claro" ? "text-[#09061a]" : "text-[#ffffff]";
  const corSubtitulo =
    tema === "claro" ? "text-[#171230]" : "text-[#d8cef2]";

  if (variante === "cabecalho") {
    return (
      <div className={`inline-flex items-center gap-2.5 ${className}`}>
        <SimboloCuboSvg tamanhoClasses="h-10 w-10 sm:h-11 sm:w-11" />
        <div className="flex flex-col justify-center leading-none">
          <div className="flex items-center tracking-tight font-black text-lg sm:text-xl">
            <span className={corTextoPrincipal}>NewGen</span>
            <span className="bg-gradient-to-r from-[#a855f7] via-[#4f46e5] to-[#0088ff] bg-clip-text text-transparent">
              ST
            </span>
          </div>
          <span
            className={`text-[7.5px] sm:text-[8.5px] font-semibold uppercase tracking-[0.2em] mt-0.5 ${corSubtitulo}`}
          >
            Controle de Estoque Inteligente
          </span>
          {/* Barra tecnológica inferior com listras inclinadas */}
          <svg
            viewBox="0 0 240 8"
            className="w-full max-w-[168px] h-1.5 mt-0.5"
            aria-hidden="true"
          >
            <defs>
              <linearGradient id={idBarra} x1="0" y1="0" x2="200" y2="0" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stopColor="#9333ea" />
                <stop offset="55%" stopColor="#4f46e5" />
                <stop offset="100%" stopColor="#0088ff" />
              </linearGradient>
            </defs>
            <polygon points="0,2 194,2 191,6 0,6" fill={`url(#${idBarra})`} />
            <polygon points="198,1 204,1 199,7 193,7" fill="#0077ff" />
            <polygon points="207,1 213,1 208,7 202,7" fill="#0077ff" />
            <polygon points="216,1 222,1 217,7 211,7" fill="#0066ff" />
            <polygon points="225,1 238,1 233,7 220,7" fill="#0055ff" />
          </svg>
        </div>
      </div>
    );
  }

  // Variante "completa" — Destaque principal (ex.: Tela de Login)
  return (
    <div
      className={`inline-flex flex-col sm:flex-row items-center justify-center gap-3.5 sm:gap-4 ${className}`}
    >
      <SimboloCuboSvg tamanhoClasses="h-20 w-20 sm:h-24 sm:w-24 drop-shadow-[0_6px_20px_rgba(124,58,237,0.35)]" />

      <div className="flex flex-col items-center sm:items-start leading-none">
        <div className="flex items-baseline tracking-tight font-black text-3xl sm:text-4xl">
          <span className={corTextoPrincipal}>NewGen</span>
          <span className="bg-gradient-to-r from-[#b833ff] via-[#4f46e5] to-[#0088ff] bg-clip-text text-transparent">
            ST
          </span>
        </div>

        <span
          className={`text-[9px] sm:text-[10.5px] font-bold uppercase tracking-[0.25em] mt-1.5 text-center sm:text-left ${corSubtitulo}`}
        >
          Controle de Estoque Inteligente
        </span>

        {/* Barra tecnológica inferior com as 4 listras inclinadas da marca */}
        <svg
          viewBox="0 0 320 10"
          className="w-64 sm:w-72 h-2.5 mt-1.5"
          aria-hidden="true"
        >
          <defs>
            <linearGradient id={idBarra} x1="0" y1="0" x2="260" y2="0" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#9333ea" />
              <stop offset="55%" stopColor="#4f46e5" />
              <stop offset="100%" stopColor="#0088ff" />
            </linearGradient>
          </defs>
          <polygon points="0,3 258,3 254,7.5 0,7.5" fill={`url(#${idBarra})`} />
          <polygon points="264,1 272,1 265,9 257,9" fill="#0080ff" />
          <polygon points="276,1 284,1 277,9 269,9" fill="#0073ff" />
          <polygon points="288,1 296,1 289,9 281,9" fill="#0066ff" />
          <polygon points="300,1 318,1 311,9 293,9" fill="#0055ff" />
        </svg>
      </div>
    </div>
  );
}
