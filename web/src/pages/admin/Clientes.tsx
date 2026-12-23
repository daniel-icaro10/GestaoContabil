import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Building2, ChevronDown, ChevronRight, Pencil, Search, Settings2, Trash2, Users } from 'lucide-react';
import { api } from '../../lib/api';
import { dateBR, money } from '../../lib/format';
import { REGIME_COLORS, soma, type CompanyData } from '../../lib/tax';
import { CompanyEditModal, type EditTarget } from '../../components/CompanyEditModal';
import { Badge, Button, Card, Empty, Modal, PageHeader, Select, Spinner, Stat, clsx, useToast } from '../../components/ui';

interface AdminUser {
  id: number;
  name: string;
  email: string;
  role: 'admin' | 'user';
  active: boolean;
  phone: string;
  companies: number;
  createdAt: string;
  subscription: null | { state: string; periodEnd: string | null; planName: string | null };
}

type AdminCompany = CompanyData & {
  id: number;
  userId: number;
  userName: string;
  userEmail: string;
  createdAt: string;
  updatedAt: string;
};

const SUB_BADGE: Record<string, { label: string; tone: 'ok' | 'warn' | 'danger' | 'neutral' | 'accent' }> = {
  active: { label: 'Ativa', tone: 'ok' },
  grace: { label: 'Tolerância', tone: 'warn' },
  expired: { label: 'Expirada', tone: 'danger' },
  pending: { label: 'Pendente', tone: 'accent' },
  none: { label: 'Sem plano', tone: 'neutral' },
};

const pickData = (c: AdminCompany): CompanyData => ({
  empresa: c.empresa,
  faturamento: c.faturamento,
  folha: c.folha,
  custos: c.custos,
  creditos: c.creditos,
});

export default function Clientes() {
  const toast = useToast();
  const [users, setUsers] = useState<AdminUser[] | null>(null);
  const [companies, setCompanies] = useState<AdminCompany[]>([]);
  const [q, setQ] = useState('');
  const [subFilter, setSubFilter] = useState('');
  const [open, setOpen] = useState<Set<number>>(new Set());
  const [edit, setEdit] = useState<EditTarget | null>(null);
  const [del, setDel] = useState<AdminCompany | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const [u, c] = await Promise.all([api<AdminUser[]>('/admin/users'), api<AdminCompany[]>('/admin/companies')]);
    setUsers(u.filter((x) => x.role === 'user'));
    setCompanies(c);
  }, []);

  useEffect(() => {
    load().catch((e) => toast(e.message, 'danger'));
  }, [load, toast]);

  const byUser = useMemo(() => {
    const m = new Map<number, AdminCompany[]>();
    for (const c of companies) m.set(c.userId, [...(m.get(c.userId) ?? []), c]);
    return m;
  }, [companies]);

  const rows = useMemo(() => {
    const t = q.trim().toLowerCase();
    const digits = q.replace(/\D/g, '');
    return (users ?? [])
      .map((u) => {
        const own = byUser.get(u.id) ?? [];
        const userHit = !t || `${u.name} ${u.email}`.toLowerCase().includes(t);
        const matching = own.filter(
          (c) =>
            !t ||
            c.empresa.razaoSocial.toLowerCase().includes(t) ||
            c.empresa.nomeFantasia.toLowerCase().includes(t) ||
            (digits.length > 0 && c.empresa.cnpj.replace(/\D/g, '').includes(digits)),
        );
        return { u, own, shown: userHit ? own : matching, hit: userHit || matching.length > 0 };
      })
      .filter((r) => r.hit && (!subFilter || (r.u.subscription?.state ?? 'none') === subFilter));
  }, [users, byUser, q, subFilter]);

  if (!users) return <Spinner />;

  const totalRevenue = companies.reduce((s, c) => s + soma(c.faturamento.meses), 0);
  const activeSubs = users.filter((u) => u.subscription?.state === 'active').length;
  const toggle = (id: number) =>
    setOpen((s) => {
      const n = new Set(s);
      if (!n.delete(id)) n.add(id);
      return n;
    });

  const confirmDelete = async () => {
    if (!del) return;
    setBusy(true);
    try {
      await api(`/admin/companies/${del.id}`, { method: 'DELETE' });
      await load();
      toast('Empresa excluída.');
      setDel(null);
    } catch (e: any) {
      toast(e.message, 'danger');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Administração"
        title="Clientes e empresas"
        description="Todos os usuários da ferramenta, as empresas de cada um e os dados para consultar, editar ou excluir."
        actions={
          <Link to="/admin/usuarios">
            <Button variant="outline" icon={<Settings2 size={14} />}>
              Usuários e permissões
            </Button>
          </Link>
        }
      />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="Clientes" value={users.length} sub={`${users.filter((u) => u.active).length} ativos`} icon={<Users size={16} />} />
        <Stat label="Assinaturas ativas" value={activeSubs} sub={`${users.length - activeSubs} sem assinatura ativa`} />
        <Stat label="Empresas cadastradas" value={companies.length} icon={<Building2 size={16} />} />
        <Stat label="Faturamento somado (12m)" value={money(totalRevenue)} sub="Soma de todas as empresas" />
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <div className="relative w-full max-w-md">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
          <input className="input pl-9" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar cliente, e-mail, empresa ou CNPJ..." />
        </div>
        <div className="w-48">
          <Select value={subFilter} onChange={(e) => setSubFilter(e.target.value)}>
            <option value="">Todas as assinaturas</option>
            {Object.entries(SUB_BADGE).map(([k, v]) => (
              <option key={k} value={k}>
                {v.label}
              </option>
            ))}
          </Select>
        </div>
      </div>

      {rows.length === 0 ? (
        <Empty icon={<Users size={28} />} title="Nenhum cliente encontrado." />
      ) : (
        <Card padded={false} className="overflow-hidden">
          <div className="overflow-x-auto scroll-thin">
            <table className="table-clean">
              <thead>
                <tr>
                  <th />
                  <th>Cliente</th>
                  <th>Assinatura</th>
                  <th className="text-right">Empresas</th>
                  <th className="text-right">Faturamento (12m)</th>
                  <th>Cadastro</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(({ u, own, shown }) => {
                  const expanded = open.has(u.id) || (q.trim() !== '' && shown.length > 0 && shown.length < own.length);
                  const sb = SUB_BADGE[u.subscription?.state ?? 'none'];
                  return (
                    <Fragment key={u.id}>
                      <tr className="cursor-pointer" onClick={() => toggle(u.id)}>
                        <td className="w-8 text-muted">{expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}</td>
                        <td>
                          <Link to={`/admin/clientes/${u.id}`} onClick={(e) => e.stopPropagation()} className="font-medium hover:text-accent hover:underline underline-offset-4">
                            {u.name}
                          </Link>
                          <p className="text-xs text-muted">
                            {u.email}
                            {u.phone ? ` · ${u.phone}` : ''}
                          </p>
                        </td>
                        <td>
                          <Badge tone={sb.tone}>{sb.label}</Badge>
                          {u.subscription?.periodEnd && (
                            <p className="num mt-0.5 text-[11px] text-muted">
                              {u.subscription.planName} · até {dateBR(u.subscription.periodEnd)}
                            </p>
                          )}
                        </td>
                        <td className="num text-right">{own.length}</td>
                        <td className="num text-right">{money(own.reduce((s, c) => s + soma(c.faturamento.meses), 0))}</td>
                        <td className="num text-xs text-muted">{dateBR(u.createdAt)}</td>
                        <td>
                          <span className={clsx('inline-flex items-center gap-1.5 text-xs', u.active ? 'text-ok' : 'text-muted')}>
                            <span className={clsx('h-1.5 w-1.5 rounded-full', u.active ? 'bg-ok' : 'bg-muted')} />
                            {u.active ? 'Ativo' : 'Inativo'}
                          </span>
                        </td>
                      </tr>
                      {expanded && (
                        <tr>
                          <td />
                          <td colSpan={6} className="bg-subtle/50 !p-0">
                            {shown.length === 0 ? (
                              <p className="px-4 py-4 text-sm text-muted">Este cliente ainda não cadastrou empresas.</p>
                            ) : (
                              <table className="w-full text-sm">
                                <thead>
                                  <tr className="text-left text-xs text-muted">
                                    <th className="px-4 py-2 font-medium">Empresa</th>
                                    <th className="px-4 py-2 font-medium">Regime</th>
                                    <th className="px-4 py-2 font-medium">Atividade / UF</th>
                                    <th className="px-4 py-2 text-right font-medium">Faturamento (12m)</th>
                                    <th className="px-4 py-2 font-medium">Atualizado</th>
                                    <th />
                                  </tr>
                                </thead>
                                <tbody>
                                  {shown.map((c) => (
                                    <tr key={c.id} className="border-t border-line">
                                      <td className="px-4 py-2.5">
                                        <p className="font-medium">{c.empresa.razaoSocial || 'Empresa sem nome'}</p>
                                        <p className="num text-xs text-muted">{c.empresa.cnpj || '—'}</p>
                                      </td>
                                      <td className="px-4 py-2.5">
                                        <span className="inline-flex items-center gap-1.5 text-xs">
                                          <span className="h-1.5 w-1.5 rounded-full" style={{ background: REGIME_COLORS[c.empresa.regimeAtual] }} />
                                          {c.empresa.regimeAtual}
                                        </span>
                                      </td>
                                      <td className="px-4 py-2.5 text-xs text-muted">
                                        {c.empresa.tipoAtividade} · {c.empresa.estado}
                                      </td>
                                      <td className="num px-4 py-2.5 text-right">{money(soma(c.faturamento.meses))}</td>
                                      <td className="num px-4 py-2.5 text-xs text-muted">{dateBR(c.updatedAt)}</td>
                                      <td className="px-4 py-2.5">
                                        <div className="flex justify-end gap-0.5">
                                          <IconBtn
                                            title="Ver e editar dados"
                                            onClick={() => setEdit({ id: c.id, owner: u.name, data: structuredClone(pickData(c)) })}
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
                            )}
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
      )}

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
            <Button variant="danger" loading={busy} onClick={confirmDelete}>
              Excluir
            </Button>
          </>
        }
      >
        <p className="text-sm text-muted">
          Excluir <span className="font-medium text-fg">{del?.empresa.razaoSocial || 'esta empresa'}</span> de{' '}
          <span className="font-medium text-fg">{del?.userName}</span> e todos os seus dados? Esta ação não pode ser desfeita.
        </p>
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
