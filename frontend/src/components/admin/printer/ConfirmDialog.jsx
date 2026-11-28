import { useEffect, useState } from 'react';
import { Modal } from '../../ui/Modal';
import { Button } from '../../ui/Button';
import { Input } from '../../ui/Input';

// Confirmação para comandos que mexem na máquina. typeToConfirm exige digitar a palavra.
export function ConfirmDialog({ open, title, description, confirmLabel = 'Confirmar', tone = 'danger', typeToConfirm, onConfirm, onClose }) {
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) {
      setTyped('');
      setBusy(false);
    }
  }, [open]);

  const blocked = typeToConfirm && typed.trim().toUpperCase() !== typeToConfirm;

  const run = async () => {
    setBusy(true);
    try {
      await onConfirm(typed.trim().toUpperCase());
      onClose();
    } catch {
      setBusy(false);
    }
  };

  return (
    <Modal isOpen={open} onClose={busy ? () => {} : onClose} title={title} className="max-w-md">
      <div className="space-y-4">
        {description && <div className="text-[15px] leading-relaxed text-text-2">{description}</div>}
        {typeToConfirm && (
          <Input
            label={`Digite ${typeToConfirm} para confirmar`}
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            autoFocus
            autoComplete="off"
          />
        )}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button variant="outline" size="sm" onClick={onClose} disabled={busy}>
            Voltar
          </Button>
          <Button variant={tone === 'danger' ? 'danger' : 'primary'} size="sm" onClick={run} loading={busy} disabled={blocked}>
            {confirmLabel}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
