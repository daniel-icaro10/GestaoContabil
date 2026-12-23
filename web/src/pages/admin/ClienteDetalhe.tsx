import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, Building2, CalendarClock, Pencil, Power, ShieldOff, Trash2 } from 'lucide-react';
import { api } from '../../lib/api';
import { cents, dateBR, formatDoc, money } from '../../lib/format';
import { moduleLabel, type ModuleId } from '../../lib/pages';
import { REGIME_COLORS, soma, type CompanyData } from '../../lib/tax';
import { CompanyEditModal, type EditTarget } from '../../components/CompanyEditModal';
import { InvoiceStatus, type InvoiceRow } from '../../components/InvoicePayment';
import { Alert, Badge, Button, Card, CardTitle, Empty, Field, Input, KV, Modal, PageHeader, Select, Spinner, clsx, useToast } from '../../components/ui';

interface AdminUser {
  id: number;
  name: string;
  email: string;
  role: 'admin' | 'user';
  active: boolean;
  modules: ModuleId[];
  grantedModules: ModuleId[];
  document: string;
  phone: string;
  createdAt: string;
  subscription: null | { state: string; periodEnd: string | null; planId: number; planName: string | null };
}
type AdminCompany = CompanyData & { id: number; userId: number; createdAt: string; updatedAt: string };
interface Plan {
  id: number;
  name: string;
}

const SUB_BADGE: Record<string, { label: string; tone: 'ok' | 'warn' | 'danger' | 'neutral' | 'accent' }> = {
  active: { label: 'Ativa', tone: 'ok' },
  grace: { label: 'Tolerância', tone: 'warn' },
  expired: { label: 'Expirada', tone: 'danger' },
  pending: { label: 'Pendente', tone: 'accent' },
  none: { label: 'Sem plano', tone: 'neutral' },
};

export default function ClienteDetalhe() {
  const { id } = useParams();
  const userId = Number(id);
  const toast = useToast();
  const [user, setUser] = useState<AdminUser | null>(null);
  const [companies, setCompanies] = useState<AdminCompany[]>([]);
  const [invoices, setInvoices] = useState<InvoiceRow[]>([]);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [missing, setMissing] = useState(false);
  const [edit, setEdit] = useState<EditTarget | null>(null);
  const [del, setDel] = useState<AdminCompany | null>(null);
  const [access, setAccess] = useState<{ planId: number; until: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const [users, comps, inv, pl] = await Promise.all([
      api<AdminUser[]>('/admin/users'),
      api<(AdminCompany & { userId: number })[]>('/admin/companies'),
      api<InvoiceRow[]>(`/admin/invoices?userId=${userId}`),
      api<Plan[]>('/admin/plans'),
    ]);
    const u = users.find((x) => x.id === userId);
    if (!u) return setMissing(true);
    setUser(u);
    setCompanies(comps.filter((c) => c.userId === userId));
    setInvoices(inv);
    setPlans(pl);
  }, [userId]);

  useEffect(() => {
    load().catch((e) => toast(e.message, 'danger'));
  }, [load, toast]);

  const act = async (fn: () => Promise<unknown>, msg: string) => {
    setBusy(true);
    try {
      await fn();
      await load();
      toast(msg);
      return true;
    } catch (e: any) {
      toast(e.message, 'danger');
      return false;
    } finally {
      setBusy(false);
    }
  };

  if (missing)
    return (
      <div className="space-y-4">
        <Alert tone="danger">Cliente não encontrado.</Alert>
        <Link to="/admin/clientes" className="text-sm underline underline-offset-4">
          Voltar para clientes
        </Link>
      </div>
    );
  if (!user) return <Spinner />;

  const sb = SUB_BADGE[user.subscription?.state ?? 'none'];
  const paid = invoices.filter((i) => i.status === 'PAID').reduce((s, i) => s + i.amount_cents, 0);
  const open = invoices.filter((i) => ['OPEN', 'LATE', 'IN_PAYMENT'].includes(i.status));

  const toggleActive = () =>
    act(
      () =>
        api(`/admin/users/${user.id}`, {
          method: 'PUT',
          body: {
            name: user.name,
            email: user.email,
            role: user.role,
            active: !user.active,
            modules: user.grantedModules,
            document: user.document,
            phone: user.phone,
          },
        }),
      user.active ? 'Cliente desativado.' : 'Cliente ativado.',
    );

  return (
    <div className="space-y-6">
      <Link to="/admin/clientes" className="inline-flex items-center gap-1.5 text-sm text-muted hover:text-fg">
        <ArrowLeft size={14} /> Clientes e empresas
      </Link>
      <PageHeader
        eyebrow="Cliente"
        title={user.name}
        description={user.email}
        actions={
          <>
            <Button
              variant="outline"
              icon={<CalendarClock size={14} />}
              onClick={() =>
                setAccess({
                  planId: user.subscription?.planId ?? plans[0]?.id ?? 0,
                  until: new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10),
                })
              }
            >
              Liberar acesso
            </Button>
            <Button variant="outline" icon={<Power size={14} />} onClick={toggleActive} loading={busy}>
              {user.active ? 'Desativar' : 'Ativar'}
            </Button>
            <Link to="/admin/usuarios">
              <Button variant="outline">Permissões e senha</Button>
            </Link>
          </>
        }
      />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card>
          <CardTitle>Dados do cliente</CardTitle>
          <div className="space-y-2">
            <KV label="Status" value={<span className={user.active ? 'text-ok' : 'text-muted'}>{user.active ? 'Ativo' : 'Inativo'}</span>} />
            <KV label="CPF/CNPJ" value={user.document ? formatDoc(user.document) : '—'} />
            <KV label="Telefone" value={user.phone || '—'} />
            <KV label="Cadastro" value={dateBR(user.createdAt)} />
          </div>
        </Card>
        <Card>
          <CardTitle>Assinatura</CardTitle>
          <div className="space-y-2">
            <KV label="Situação" value={<Badge tone={sb.tone}>{sb.label}</Badge>} />
            <KV label="Plano" value={user.subscription?.planName ?? '—'} />
            <KV label="Válida até" value={user.subscription?.periodEnd ? dateBR(user.subscription.periodEnd) : '—'} />
            <KV label="Total pago" value={cents(paid)} />
            {open.length > 0 && <KV label="Em aberto" value={`${open.length} (${cents(open.reduce((s, i) => s + i.amount_cents, 0))})`} tone="text-warn" />}
          </div>
        </Card>
        <Card>
          <CardTitle>Módulos com acesso</CardTitle>
          {user.modules.length === 0 ? (
            <p className="text-sm text-muted">Nenhum módulo liberado.</p>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {user.modules.map((m) => (
                <Badge key={m} tone={user.grantedModules.includes(m) ? 'accent' : 'neutral'}>
                  {moduleLabel(m)}
                </Badge>
              ))}
            </div>
          )}
          <p className="mt-3 text-xs text-muted">Em destaque: liberados pelo admin. Os demais vêm do plano.</p>
        </Card>
      </div>

      <Card padded={false} className="overflow-hidden">
        <div className="border-b border-line px-5 py-4">
          <h2 className="text-sm font-semibold">Empresas ({companies.length})</h2>
        </div>
        {companies.length === 0 ? (
          <Empty icon={<Building2 size={28} />} title="Este cliente ainda não cadastrou empresas." />
        ) : (
          <div className="overflow-x-auto scroll-thin">
            <table className="table-clean">
              <thead>
                <tr>
                  <th>Empresa</th>
                  <th>Regime</th>
                  <th>Atividade / UF</th>
                  <th className="text-right">Faturamento (12m)</th>
                  <th>Atualizado</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {companies.map((c) => (
                  <tr key={c.id}>
                    <td>
                      <p className="font-medium">{c.empresa.razaoSocial || 'Empresa sem nome'}</p>
                      <p className="num text-xs text-muted">{c.empresa.cnpj || '—'}</p>
                    </td>
                    <td>
                      <span className="inline-flex items-center gap-1.5 text-xs">
                        <span className="h-1.5 w-1.5 rounded-full" style={{ background: REGIME_COLORS[c.empresa.regimeAtual] }} />
                        {c.empresa.regimeAtual}
                      </span>
                    </td>
                    <td className="text-xs text-muted">
                      {c.empresa.tipoAtividade} · {c.empresa.estado}
                    </td>
                    <td className="num text-right">{money(soma(c.faturamento.meses))}</td>
                    <td className="num text-xs text-muted">{dateBR(c.updatedAt)}</td>
                    <td>
                      <div className="flex justify-end gap-0.5">
                        <IconBtn
                          title="Ver e editar dados"
                          onClick={() =>
                            setEdit({
                              id: c.id,
                              owner: user.name,
                              data: structuredClone({ empresa: c.empresa, faturamento: c.faturamento, folha: c.folha, custos: c.custos, creditos: c.creditos }),
                            })
                          }
                        >
                          <Pencil size={14} />
                        </IconBtn>
                        <IconBtn title="Excluir" danger onClick={() => setDel(c)}>
                          <Trash2 size={14} />
                        </IconBtn>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card padded={false} className="overflow-hidden">
        <div className="border-b border-line px-5 py-4">
          <h2 className="text-sm font-semibold">Faturas ({invoices.length})</h2>
        </div>
        {invoices.length === 0 ? (
          <p className="px-5 py-8 text-center text-sm text-muted">Nenhuma fatura emitida para este cliente.</p>
        ) : (
          <div className="overflow-x-auto scroll-thin">
            <table className="table-clean">
              <thead>
                <tr>
                  <th>Emissão</th>
                  <th>Plano</th>
                  <th>Vencimento</th>
                  <th className="text-right">Valor</th>
                  <th>Status</th>
                  <th>Pago em</th>
                </tr>
              </thead>
              <tbody>
                {invoices.map((i) => (
                  <tr key={i.id}>
                    <td className="num text-xs">{dateBR(i.created_at)}</td>
                    <td className="text-xs">{i.plan_name ?? '—'}</td>
                    <td className="num text-xs">{dateBR(i.due_date)}</td>
                    <td className="num text-right">{cents(i.amount_cents)}</td>
                    <td>
                      <InvoiceStatus status={i.status} />
                      {i.manual ? <span className="ml-1.5 text-[11px] text-muted">baixa manual</span> : null}
                    </td>
                    <td className="num text-xs text-muted">{i.paid_at ? dateBR(i.paid_at) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <CompanyEditModal target={edit} onClose={() => setEdit(null)} onSaved={load} />

      <Modal
        open={!!del}
        onClose={() => setDel(null)}
        title="Excluir empresa"
        footer={
          <>
            <Button variant="ghost" onClick={() => setDel(null)}>
              Cancelar
            </Button>
            <Button
              variant="danger"
              loading={busy}
              onClick={async () => {
                if (await act(() => api(`/admin/companies/${del!.id}`, { method: 'DELETE' }), 'Empresa excluída.')) setDel(null);
              }}
            >
              Excluir
            </Button>
          </>
        }
      >
        <p className="text-sm text-muted">
          Excluir <span className="font-medium text-fg">{del?.empresa.razaoSocial || 'esta empresa'}</span> e todos os seus dados? Esta ação
          não pode ser desfeita.
        </p>
      </Modal>

      <Modal
        open={!!access}
        onClose={() => setAccess(null)}
        title="Liberar acesso manualmente"
        description={user.name}
        footer={
          <>
            <Button
              variant="danger"
              icon={<ShieldOff size={14} />}
              className="mr-auto"
              loading={busy}
              onClick={async () => {
                if (await act(() => api(`/admin/users/${user.id}/revoke`, { method: 'POST' }), 'Acesso revogado.')) setAccess(null);
              }}
            >
              Revogar
            </Button>
            <Button variant="ghost" onClick={() => setAccess(null)}>
              Cancelar
            </Button>
            <Button
              loading={busy}
              disabled={!access?.planId}
              onClick={async () => {
                if (await act(() => api(`/admin/users/${user.id}/access`, { body: access }), 'Acesso liberado.')) setAccess(null);
              }}
            >
              Liberar
            </Button>
          </>
        }
      >
        {access && (
          <div className="space-y-4">
            {plans.length === 0 && <Alert tone="warn">Cadastre um plano em Planos antes de liberar acesso.</Alert>}
            <Field label="Plano">
              <Select value={access.planId} onChange={(e) => setAccess({ ...access, planId: Number(e.target.value) })}>
                {plans.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Acesso válido até">
              <Input type="date" value={access.until} onChange={(e) => setAccess({ ...access, until: e.target.value })} />
            </Field>
          </div>
        )}
      </Modal>
    </div>
  );
}

function IconBtn({ children, title, onClick, danger }: { children: React.ReactNode; title: string; onClick(): void; danger?: boolean }) {
  return (
    <button
      title={title}
      onClick={onClick}
      className={clsx('rounded-md p-1.5 text-muted transition hover:bg-subtle', danger ? 'hover:text-danger' : 'hover:text-fg')}
    >
      {children}
    </button>
  );
}
