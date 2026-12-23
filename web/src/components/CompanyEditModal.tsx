import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { MESES_CURTOS } from '../lib/format';
import type { CompanyData } from '../lib/tax';
import { CREDITO_FIELDS, CUSTO_FIELDS, DESPESA_FIELDS, FOLHA_FIELDS } from '../lib/fields';
import { EmpresaFields } from './EmpresaForm';
import { Button, Modal, MoneyInput, clsx, useToast } from './ui';

export interface EditTarget {
  id: number;
  owner: string;
  data: CompanyData;
}

const TABS = [
  { id: 'empresa', label: 'Empresa' },
  { id: 'faturamento', label: 'Faturamento' },
  { id: 'folha', label: 'Folha' },
  { id: 'custos', label: 'Custos e despesas' },
  { id: 'creditos', label: 'Créditos' },
] as const;
type Tab = (typeof TABS)[number]['id'];


export function CompanyEditModal({
  target,
  onClose,
  onSaved,
}: {
  target: EditTarget | null;
  onClose(): void;
  onSaved(): Promise<unknown> | void;
}) {
  const toast = useToast();
  const [data, setData] = useState<CompanyData | null>(null);
  const [tab, setTab] = useState<Tab>('empresa');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setData(target ? target.data : null);
    setTab('empresa');
  }, [target]);

  const save = async () => {
    if (!target || !data) return;
    setBusy(true);
    try {
      await api(`/admin/companies/${target.id}`, { method: 'PUT', body: data });
      await onSaved();
      toast('Empresa atualizada.');
      onClose();
    } catch (e: any) {
      toast(e.message, 'danger');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={!!target}
      onClose={onClose}
      wide
      title="Dados da empresa"
      description={target ? `Cliente: ${target.owner}` : undefined}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancelar
          </Button>
          <Button onClick={save} loading={busy}>
            Salvar alterações
          </Button>
        </>
      }
    >
      {target && data && (
        <div className="space-y-5">
          <div className="flex flex-wrap gap-1 border-b border-line">
            {TABS.map((t) => (
              <button
                key={t.id}
                onClick={() => setTab(t.id)}
                className={clsx(
                  '-mb-px border-b-2 px-3 py-2 text-sm transition',
                  tab === t.id ? 'border-accent font-medium text-fg' : 'border-transparent text-muted hover:text-fg',
                )}
              >
                {t.label}
              </button>
            ))}
          </div>
          <EditTab tab={tab} data={data} onChange={setData} />
          <p className="text-xs text-muted">Se o cliente estiver com esta empresa aberta, ele verá a alteração ao recarregar a página.</p>
        </div>
      )}
    </Modal>
  );
}

function EditTab({ tab, data: d, onChange }: { tab: Tab; data: CompanyData; onChange(d: CompanyData): void }) {
  const grid = 'grid grid-cols-1 gap-4 sm:grid-cols-2';
  switch (tab) {
    case 'empresa':
      return <EmpresaFields value={d.empresa} onChange={(p) => onChange({ ...d, empresa: { ...d.empresa, ...p } })} />;
    case 'faturamento':
      return (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
          {MESES_CURTOS.map((m, i) => (
            <MoneyInput
              key={m}
              label={m}
              value={d.faturamento.meses[i] ?? 0}
              onChange={(v) => onChange({ ...d, faturamento: { ...d.faturamento, meses: d.faturamento.meses.map((x, j) => (j === i ? v : x)) } })}
            />
          ))}
        </div>
      );
    case 'folha':
      return (
        <div className={grid}>
          {FOLHA_FIELDS.map((f) => (
            <MoneyInput key={f.key} label={f.label} value={d.folha[f.key]} onChange={(v) => onChange({ ...d, folha: { ...d.folha, [f.key]: v } })} />
          ))}
        </div>
      );
    case 'custos':
      return (
        <div className="space-y-5">
          <div className={grid}>
            {CUSTO_FIELDS.map((f) => (
              <MoneyInput key={f.key} label={f.label} value={d.custos[f.key]} onChange={(v) => onChange({ ...d, custos: { ...d.custos, [f.key]: v } })} />
            ))}
          </div>
          <p className="text-xs font-medium uppercase tracking-wide text-muted">Despesas</p>
          <div className={grid}>
            {DESPESA_FIELDS.map((f) => (
              <MoneyInput key={f.key} label={f.label} value={d.custos[f.key]} onChange={(v) => onChange({ ...d, custos: { ...d.custos, [f.key]: v } })} />
            ))}
          </div>
        </div>
      );
    case 'creditos':
      return (
        <div className={grid}>
          {CREDITO_FIELDS.map((f) => (
            <MoneyInput
              key={f.key}
              label={f.label}
              tip={f.tip}
              value={d.creditos[f.key]}
              onChange={(v) => onChange({ ...d, creditos: { ...d.creditos, [f.key]: v } })}
            />
          ))}
        </div>
      );
  }
}

