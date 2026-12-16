/**
 * Marca textual provisória. O logotipo oficial (vetor/PNG em alta resolução) ainda
 * não foi recebido; por orientação do Blueprint §3, o símbolo não é redesenhado.
 * Quando o arquivo chegar, substituir aqui e em public/icons (ver docs/BRAND.md).
 */
export function Wordmark({ size = 'md' }: { size?: 'md' | 'lg' }) {
  return (
    <span className={`wordmark ${size === 'lg' ? 'lg' : ''}`} aria-label="ARMOVIG">
      <span className="mark" aria-hidden="true">
        A
      </span>
      <span aria-hidden="true">ARMOVIG</span>
    </span>
  );
}

export const TAGLINE = 'Sempre alerta, sempre pronto, sua tranquilidade assegurada.';
