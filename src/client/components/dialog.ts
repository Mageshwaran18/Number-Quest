// Modal dialogs built on the native <dialog> element: focus is trapped inside,
// Escape closes, and focus returns to whatever opened it. Closing plays a short
// exit animation unless the player prefers reduced motion.

import { h } from '../core/dom.js';
import { prefersReducedMotion } from '../core/motion.js';

export function openModal(dialog: HTMLDialogElement): void {
  if (dialog.open) return;
  dialog.classList.remove('is-closing');
  dialog.showModal();
}

export function closeModal(dialog: HTMLDialogElement): Promise<void> {
  return new Promise((resolve) => {
    if (!dialog.open) return resolve();
    if (prefersReducedMotion()) {
      dialog.close();
      return resolve();
    }
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      dialog.classList.remove('is-closing');
      if (dialog.open) dialog.close();
      resolve();
    };
    dialog.classList.add('is-closing');
    dialog.addEventListener('animationend', (event) => event.target === dialog && finish());
    window.setTimeout(finish, 320); // in case no animation runs
  });
}

/** Escape and a click on the backdrop close the dialog (with its exit animation). */
export function wireDismiss(dialog: HTMLDialogElement, onClose?: () => void): void {
  dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    void closeModal(dialog);
  });
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) void closeModal(dialog); // the backdrop is part of the dialog element
  });
  if (onClose) dialog.addEventListener('close', onClose);
}

export interface ConfirmOptions {
  readonly title: string;
  readonly message: string;
  readonly confirmLabel: string;
  readonly cancelLabel: string;
  /** The confirm action throws something away, so it is styled as a warning. */
  readonly danger?: boolean;
}

let openConfirm: Promise<boolean> | null = null;

/**
 * Asks a yes/no question. Resolves true for the confirm button and false for
 * cancel, Escape or a click outside. The safe choice (cancel) has the focus.
 */
export function confirmDialog(options: ConfirmOptions): Promise<boolean> {
  if (openConfirm) return openConfirm; // one question at a time
  const titleId = 'confirm-title';
  const descId = 'confirm-message';
  let answer = false;

  const cancel = h('button', { class: 'button button-secondary', text: options.cancelLabel, attrs: { type: 'button', autofocus: true }, data: { testid: 'confirm-cancel' } });
  const ok = h('button', {
    class: `button ${options.danger ? 'button-danger' : 'button-primary'}`,
    text: options.confirmLabel,
    attrs: { type: 'button' },
    data: { testid: 'confirm-ok' },
  });
  const dialog = h(
    'dialog',
    { class: 'modal confirm', attrs: { 'aria-labelledby': titleId, 'aria-describedby': descId }, data: { testid: 'confirm-dialog' } },
    h('div', { class: 'modal-body' },
      h('h2', { id: titleId, class: 'modal-title', text: options.title }),
      h('p', { id: descId, class: 'modal-text', text: options.message }),
      h('div', { class: 'modal-actions' }, cancel, ok),
    ),
  );

  openConfirm = new Promise<boolean>((resolve) => {
    cancel.addEventListener('click', () => void closeModal(dialog));
    ok.addEventListener('click', () => {
      answer = true;
      void closeModal(dialog);
    });
    wireDismiss(dialog, () => {
      dialog.remove();
      openConfirm = null;
      resolve(answer);
    });
    document.body.append(dialog);
    openModal(dialog);
    cancel.focus();
  });
  return openConfirm;
}
