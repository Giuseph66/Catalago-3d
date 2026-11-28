import { useEffect, useRef } from 'react';

/**
 * Faz o botão "voltar" do navegador (e do Android) fechar o modal/drawer aberto,
 * em vez de voltar para a página anterior.
 *
 * Cada modal aberto empurra uma entrada no histórico, marcada com `modalId`.
 * - Voltar: a entrada sai, o modal do topo fecha.
 * - Fechar pela interface (X, overlay, botão): desfaz a entrada com history.back().
 *
 * Pontos de cuidado:
 * - StrictMode monta/desmonta o efeito duas vezes. O back() de desmontagem é
 *   adiado (setTimeout) e cancelado se o modal reabrir logo em seguida, para não
 *   gerar uma entrada extra nem voltar uma página sem querer.
 * - Se a rota mudar com o modal aberto (React Router empurra uma entrada nova),
 *   não se chama back(), porque isso desfaria a navegação.
 * - Entradas órfãs (modal fechado por navegação) são puladas ao voltar.
 */

const stack = []; // { id, close } — modais abertos, do mais antigo ao mais recente
let pendingBack = null; // timer de history.back() adiado
let skipPops = 0; // popstate disparados por nós mesmos (history.back)
let listening = false;

const modalIdOf = (state) => (state && typeof state === 'object' ? state.modalId : undefined);

function onPopState(event) {
  if (skipPops > 0) {
    skipPops -= 1;
    return;
  }
  const top = stack.pop();
  if (top) {
    top.close();
    return;
  }
  // Entrada órfã de um modal que já foi fechado de outra forma: segue voltando.
  if (modalIdOf(event.state)) {
    skipPops += 1;
    window.history.back();
  }
}

function register(id, close) {
  if (!listening && typeof window !== 'undefined') {
    window.addEventListener('popstate', onPopState);
    listening = true;
  }
  stack.push({ id, close });

  if (pendingBack) {
    // Reabertura imediata (StrictMode): reaproveita a entrada atual.
    clearTimeout(pendingBack);
    pendingBack = null;
    window.history.replaceState({ ...(window.history.state || {}), modalId: id }, '');
  } else {
    window.history.pushState({ ...(window.history.state || {}), modalId: id }, '');
  }
}

function unregister(id) {
  const idx = stack.findIndex((item) => item.id === id);
  if (idx === -1) return; // já fechado pelo botão voltar
  const wasTop = idx === stack.length - 1;
  stack.splice(idx, 1);
  if (!wasTop) return;

  pendingBack = setTimeout(() => {
    pendingBack = null;
    // Só volta se a entrada atual ainda for a deste modal.
    if (modalIdOf(window.history.state) === id) {
      skipPops += 1;
      window.history.back();
    }
  }, 0);
}

let counter = 0;

export function useBackClose(isOpen, onClose) {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    if (!isOpen) return undefined;
    counter += 1;
    const id = `modal-${counter}`;
    register(id, () => closeRef.current?.());
    return () => unregister(id);
  }, [isOpen]);
}
