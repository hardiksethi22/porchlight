/** Native dialogs contain keyboard focus and return it to the opener when unmounted. */
export function showModal(dialog: HTMLDialogElement | null) {
  if (!dialog) return;
  dialog.showModal();
  return () => dialog.close();
}
