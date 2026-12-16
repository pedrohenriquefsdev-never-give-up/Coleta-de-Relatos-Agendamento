"use client";

import { addDays, format, startOfWeek } from "date-fns";
import { ptBR } from "date-fns/locale";
import { collection, onSnapshot, orderBy, query } from "firebase/firestore";
import {
  CalendarCheck2,
  CalendarDays,
  CalendarRange,
  CarFront,
  CheckCircle2,
  ClipboardList,
  Clock3,
  FileText,
  Database,
  Eye,
  History,
  LogOut,
  Pencil,
  PhoneCall,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  UserRound,
  Users,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { db } from "@/lib/firebase";
import { dateHasTime } from "@/lib/agenda-availability";
import type { AgendaAvailability, AppUser, Appointment } from "@/lib/types";
import { canManageAgendaAvailability, effectiveRole, isManagementRole } from "@/lib/access-control";
import { useSession } from "./AuthGate";
import AgendaAvailabilityManager from "./AgendaAvailabilityManager";
import AppointmentModal from "./AppointmentModal";
import Plate from "./Plate";
import ProfilePanel from "./ProfilePanel";
import ThemeToggle from "./ThemeToggle";
import UserManager from "./UserManager";
import VTCallPage from "./VTCallPage";
import SGAPage from "./SGAPage";

function minutesToTime(total: number): string {
  const safe = Math.max(0, Math.min(23 * 60 + 59, total));
  return `${String(Math.floor(safe / 60)).padStart(2, "0")}:${String(safe % 60).padStart(2, "0")}`;
}

function timeToMinutesLocal(value: string): number {
  const [hour, minute] = String(value || "").split(":").map(Number);
  if (!Number.isFinite(hour) || !Number.isFinite(minute)) return -1;
  return hour * 60 + minute;
}

function expandCalendarRange(start: string, end: string, stepMinutes = 30): string[] {
  const startMinutes = timeToMinutesLocal(start);
  const endMinutes = timeToMinutesLocal(end);
  if (startMinutes < 0 || endMinutes < startMinutes) return [];
  const values: string[] = [];
  for (let cursor = startMinutes; cursor <= endMinutes; cursor += stepMinutes) values.push(minutesToTime(cursor));
  const explicitEnd = minutesToTime(endMinutes);
  if (!values.includes(explicitEnd)) values.push(explicitEnd);
  return values;
}

const defaultCalendarHours = expandCalendarRange("08:00", "17:00");

const actions: Record<string, string> = {
  LOGIN_SUCCESS: "Login realizado",
  LOGOUT: "Saiu do portal",
  APPOINTMENT_CREATED: "Criou agendamento",
  APPOINTMENT_UPDATED: "Alterou agendamento",
  APPOINTMENT_DELETED: "Excluiu agendamento",
  USER_CREATED: "Criou usuário",
  USER_UPDATED: "Alterou usuário",
  PROFILE_PHOTO_UPDATED: "Atualizou foto do perfil",
  USER_PHOTO_UPDATED_BY_DEVELOPER: "Desenvolvedor alterou foto de usuário",
  VTCALL_CREDENTIALS_UPDATED: "Atualizou configuração VTCall",
  VTCALL_CALL_REQUESTED: "Solicitou ligação VTCall",
  SGA_DOCUMENT_SENT: "Enviou PDF da coleta ao SGA",
  AGENDA_DAY_OPENED: "Liberou dia na agenda",
  AGENDA_AVAILABILITY_UPDATED: "Atualizou horários da agenda",
  AGENDA_DAY_CLOSED: "Fechou dia na agenda",
};

const tabLabels: Record<string, string> = {
  agenda: "Agenda",
  agendamentos: "Agendamentos",
  usuarios: "Usuários",
  logs: "Logs e auditoria",
  perfil: "Meu perfil",
  vtcall: "VTCall",
  disponibilidade: "Disponibilidade da agenda",
  sga: "Integração SGA",
};

const appointmentStatusLabels: Record<string, string> = {
  agendado: "Agendado",
  confirmado: "Confirmado",
  em_contato: "Em contato",
  nao_atendeu: "Não atendeu",
  reagendar: "Reagendar",
  concluido: "Concluído",
  atendido: "Concluído",
  cancelado: "Cancelado",
  nao_compareceu: "Não compareceu",
};

export default function Dashboard() {
  const { user, profile, logout } = useSession();
  const [tab, setTab] = useState("agenda");
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [users, setUsers] = useState<AppUser[]>([]);
  const [logs, setLogs] = useState<any[]>([]);
  const [logsLoading, setLogsLoading] = useState(false);
  const [logsError, setLogsError] = useState("");
  const [availability, setAvailability] = useState<Record<string, AgendaAvailability>>({});
  const [availabilityError, setAvailabilityError] = useState("");
  const [appointmentsError, setAppointmentsError] = useState("");
  const [availabilityRange, setAvailabilityRange] = useState<{ start: string; end: string } | null>(null);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("todos");
  const [responsibleFilter, setResponsibleFilter] = useState("todos");
  const [dateFilter, setDateFilter] = useState("");
  const [weekOffset, setWeekOffset] = useState(0);
  const [modal, setModal] = useState<{ item?: Appointment | null; date?: string; time?: string } | null>(null);

  useEffect(() => {
    return onSnapshot(query(collection(db, "users"), orderBy("name")), (snapshot) => {
      setUsers(snapshot.docs.map((docSnap) => { const raw = { uid: docSnap.id, ...docSnap.data() } as AppUser; return { ...raw, role: effectiveRole(raw.uid, raw.role) }; }));
    });
  }, []);

  async function loadLogs(silent = false) {
    if (!user || !profile || !isManagementRole(profile.role)) return;
    if (!silent) setLogsLoading(true);
    setLogsError("");
    try {
      const token = await user.getIdToken();
      const response = await fetch(`/api/audit?limit=200&t=${Date.now()}`, {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Não foi possível carregar os logs.");
      setLogs(Array.isArray(data.logs) ? data.logs : []);
    } catch (e) {
      setLogsError(e instanceof Error ? e.message : "Não foi possível carregar os logs.");
    } finally {
      if (!silent) setLogsLoading(false);
    }
  }

  async function loadAppointments(startDate: string, endDate: string) {
    if (!user) return;
    setAppointmentsError("");
    try {
      const token = await user.getIdToken();
      const response = await fetch(`/api/appointments?start=${encodeURIComponent(startDate)}&end=${encodeURIComponent(endDate)}&t=${Date.now()}`, {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Não foi possível carregar os agendamentos.");
      setAppointments(Array.isArray(data.appointments) ? data.appointments : []);
    } catch (error) {
      console.error("Falha ao carregar agendamentos por período", error);
      setAppointmentsError(error instanceof Error ? error.message : "Não foi possível carregar os agendamentos.");
    }
  }

  async function loadAvailability(startDate: string, endDate: string) {
    if (!user) return;
    setAvailabilityError("");
    try {
      const token = await user.getIdToken();
      const response = await fetch(`/api/agenda/availability?start=${encodeURIComponent(startDate)}&end=${encodeURIComponent(endDate)}&t=${Date.now()}`, {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Não foi possível carregar a disponibilidade da agenda.");
      const next: Record<string, AgendaAvailability> = {};
      for (const item of Array.isArray(data.availability) ? data.availability : []) {
        if (item?.date) next[String(item.date)] = item as AgendaAvailability;
      }
      setAvailability(next);
    } catch (error) {
      console.error("Falha ao carregar disponibilidade por período", error);
      setAvailabilityError(error instanceof Error ? error.message : "Não foi possível carregar a disponibilidade da agenda.");
    }
  }

  useEffect(() => {
    if (!profile || !isManagementRole(profile.role)) {
      setLogs([]);
      setLogsError("");
      return;
    }
    if (tab !== "logs") return;
    // Carrega ao entrar na aba. Atualizações adicionais ficam sob demanda pelo botão "Atualizar".
    // Evita reler até 200 documentos a cada 20 segundos enquanto a aba permanece aberta.
    loadLogs();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile, tab, user]);

  const start = useMemo(() => addDays(startOfWeek(new Date(), { weekStartsOn: 1 }), weekOffset * 7), [weekOffset]);
  const days = useMemo(() => Array.from({ length: 7 }, (_, i) => addDays(start, i)), [start]);

  useEffect(() => {
    if (!user) return;
    let rangeStart = format(start, "yyyy-MM-dd");
    let rangeEnd = format(addDays(start, 6), "yyyy-MM-dd");

    if (tab === "agendamentos") {
      rangeStart = format(addDays(new Date(), -60), "yyyy-MM-dd");
      rangeEnd = format(addDays(new Date(), 120), "yyyy-MM-dd");
    } else if (tab === "disponibilidade" && availabilityRange) {
      rangeStart = availabilityRange.start;
      rangeEnd = availabilityRange.end;
    }

    loadAppointments(rangeStart, rangeEnd);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, tab, start, availabilityRange?.start, availabilityRange?.end]);

  useEffect(() => {
    if (!user) return;
    let rangeStart = format(start, "yyyy-MM-dd");
    let rangeEnd = format(addDays(start, 97), "yyyy-MM-dd");
    if (tab === "disponibilidade" && availabilityRange) {
      rangeStart = availabilityRange.start;
      rangeEnd = availabilityRange.end;
    }
    loadAvailability(rangeStart, rangeEnd);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, tab, start, availabilityRange?.start, availabilityRange?.end]);
  const filtered = appointments.filter((a) => {
    const matchesSearch = `${a.plate} ${a.fullName} ${a.phone}`.toLowerCase().includes(search.toLowerCase());
    const matchesStatus = statusFilter === "todos" || a.status === statusFilter || (statusFilter === "concluido" && a.status === "atendido");
    const matchesResponsible = responsibleFilter === "todos" || (a.assignedTo || a.createdBy) === responsibleFilter;
    const matchesDate = !dateFilter || a.date === dateFilter;
    return matchesSearch && matchesStatus && matchesResponsible && matchesDate;
  });

  const today = format(new Date(), "yyyy-MM-dd");
  const todayItems = appointments.filter((a) => a.date === today && a.status !== "cancelado");
  const confirmed = appointments.filter((a) => a.date === today && a.status === "confirmado").length;
  const completed = appointments.filter((a) => a.date === today && (a.status === "atendido" || a.status === "concluido")).length;
  const nextAppointment = todayItems.filter((a) => a.time >= format(new Date(), "HH:mm")).sort((a, b) => a.time.localeCompare(b.time))[0];

  const calendarHours = useMemo(() => {
    const values = new Set<string>(defaultCalendarHours);
    const visibleDates = new Set(days.map((day) => format(day, "yyyy-MM-dd")));

    for (const date of visibleDates) {
      const slots = Array.isArray(availability[date]?.slots) ? availability[date].slots! : [];
      for (const slot of slots) {
        for (const time of expandCalendarRange(String(slot.start || ""), String(slot.end || ""))) values.add(time);
      }
    }

    for (const appointment of appointments) {
      if (visibleDates.has(appointment.date) && /^\d{2}:\d{2}$/.test(String(appointment.time || ""))) values.add(appointment.time);
    }

    return Array.from(values).sort((a, b) => timeToMinutesLocal(a) - timeToMinutesLocal(b));
  }, [availability, appointments, days]);

  if (!profile) return <div className="loading"><div className="spinner" /></div>;
  const currentProfile = profile;
  const canDeleteAppointments = currentProfile.role === "desenvolvedor" || currentProfile.role === "admin";
  const canEditAppointments = currentProfile.role === "desenvolvedor" || currentProfile.role === "admin" || currentProfile.role === "atendente";
  const canManageAvailability = canManageAgendaAvailability(currentProfile);
  const availableDates = Object.values(availability).filter((item) => item.enabled && item.date >= today).map((item) => item.date).sort();

  function openEdit(appointment: Appointment) {
    setModal({ item: appointment });
  }

  function renderAppointmentsTab() {
    return (
      <div className="panel">
        {appointmentsError && <div className="error">{appointmentsError}</div>}
        <div className="panel-head">
          <div>
            <h2>Todos os agendamentos</h2>
            <small>Consulte, edite e acompanhe os registros da agenda.</small>
          </div>
          <div className="toolbar">
            <div className="search-box">
              <Search size={16} />
              <input className="input" placeholder="Placa, nome ou telefone" value={search} onChange={(e) => setSearch(e.target.value)} />
            </div>
            <select className="select table-filter" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
              <option value="todos">Todos os status</option>
              <option value="agendado">Agendado</option>
              <option value="confirmado">Confirmado</option>
              <option value="em_contato">Em contato</option>
              <option value="nao_atendeu">Não atendeu</option>
              <option value="reagendar">Reagendar</option>
              <option value="concluido">Concluído</option>
              <option value="cancelado">Cancelado</option>
              <option value="nao_compareceu">Não compareceu</option>
            </select>
            <select className="select table-filter" value={responsibleFilter} onChange={(e) => setResponsibleFilter(e.target.value)}>
              <option value="todos">Todos os operadores</option>
              {users.filter((u) => u.active && u.canPerformCollections === true).map((u) => (
                <option key={u.uid} value={u.uid}>{u.name}</option>
              ))}
            </select>
            <input className="input table-date-filter" type="date" value={dateFilter} onChange={(e) => setDateFilter(e.target.value)} title="Filtrar por data" />
            {(search || statusFilter !== "todos" || responsibleFilter !== "todos" || dateFilter) && (
              <button className="btn" onClick={() => { setSearch(""); setStatusFilter("todos"); setResponsibleFilter("todos"); setDateFilter(""); }}>Limpar</button>
            )}
            {canEditAppointments && (
              <button className="btn primary" onClick={() => setModal({})}>
                <Plus size={16} /> Novo
              </button>
            )}
          </div>
        </div>

        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Data</th>
                <th>Hora</th>
                <th>Placa</th>
                <th>Nome</th>
                <th>Telefone</th>
                <th>Responsável pela coleta</th>
                <th>Agendado por</th>
                <th>Status</th>
                <th>Ações</th>
              </tr>
            </thead>
            <tbody>
              {filtered
                .sort((a, b) => `${b.date}${b.time}`.localeCompare(`${a.date}${a.time}`))
                .map((a) => (
                  <tr key={a.id}>
                    <td>{a.date.split("-").reverse().join("/")}</td>
                    <td>{a.time}</td>
                    <td><Plate value={a.plate} compact /></td>
                    <td><strong>{a.fullName}</strong></td>
                    <td>{a.phone}</td>
                    <td>{a.assignedToName || a.createdByName || "—"}</td>
                    <td>{a.createdByName || "—"}</td>
                    <td><span className={`pill status-${a.status}`}>{appointmentStatusLabels[a.status] || a.status.replaceAll("_", " ")}</span></td>
                    <td>
                      <div className="row-actions">
                        <button className="btn icon-only" title={canEditAppointments ? "Editar agendamento" : "Visualizar agendamento"} onClick={() => openEdit(a)}>
                          {canEditAppointments ? <Pencil size={15} /> : <Eye size={15} />}
                        </button>
                        {canDeleteAppointments && (
                          <button className="btn icon-only danger ghost" title="Excluir agendamento" onClick={() => openEdit(a)}>
                            <Trash2 size={15} />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              {filtered.length === 0 && (
                <tr><td colSpan={9}><div className="empty compact-empty">Nenhum agendamento encontrado com os filtros selecionados.</div></td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  function renderBody() {
    if (tab === "usuarios") {
      return isManagementRole(currentProfile.role) ? (
        <UserManager />
      ) : (
        <div className="panel"><div className="empty">Somente o Desenvolvedor e administradores podem gerenciar usuários.</div></div>
      );
    }

    if (tab === "disponibilidade") {
      return canManageAvailability ? (
        <div className="stack">
          {availabilityError && <div className="error">{availabilityError}</div>}
          <AgendaAvailabilityManager
            availability={availability}
            appointments={appointments}
            users={users}
            onChanged={(item) => {
              setAvailability((current) => ({ ...current, [item.date]: item }));
              setAvailabilityError("");
            }}
            onVisibleRangeChange={(range) => setAvailabilityRange(range)}
          />
        </div>
      ) : (
        <div className="panel"><div className="empty">Seu usuário não possui permissão para liberar dias da agenda.</div></div>
      );
    }

    if (tab === "sga") {
      return isManagementRole(currentProfile.role) ? <SGAPage /> : <div className="panel"><div className="empty">Somente o Desenvolvedor e administradores podem validar a integração SGA.</div></div>;
    }

    if (tab === "perfil") return <ProfilePanel />;

    if (tab === "vtcall") return <VTCallPage />;

    if (tab === "logs") {
      if (!isManagementRole(currentProfile.role)) {
        return <div className="panel"><div className="empty">Somente o Desenvolvedor e administradores podem consultar os logs.</div></div>;
      }
      return (
        <div className="panel">
          <div className="panel-head">
            <div>
              <h2>Logs e auditoria</h2>
              <small>Histórico das principais ações realizadas no portal.</small>
            </div>
            <button className="btn" onClick={() => loadLogs()} disabled={logsLoading}>
              <RefreshCw size={14} className={logsLoading ? "spin-icon" : ""} /> {logsLoading ? "Atualizando..." : "Atualizar"}
            </button>
          </div>
          {logsError && <div className="error logs-message">{logsError}</div>}
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Data</th>
                  <th>Usuário</th>
                  <th>Ação</th>
                  <th>Referência</th>
                </tr>
              </thead>
              <tbody>
                {logsLoading && logs.length === 0 ? (
                  <tr><td colSpan={4}><div className="empty">Carregando histórico...</div></td></tr>
                ) : logs.length === 0 && !logsError ? (
                  <tr><td colSpan={4}><div className="empty">Nenhuma atividade registrada.</div></td></tr>
                ) : (
                  logs.map((l) => (
                    <tr key={l.id}>
                      <td>{l.createdAt ? format(new Date(l.createdAt), "dd/MM/yyyy HH:mm") : "—"}</td>
                      <td>{l.userName || l.userEmail || "Sistema"}</td>
                      <td>{actions[l.action] || l.action}</td>
                      <td>{l.details?.fullName || l.details?.plate || l.details?.targetUserName || l.details?.date || l.details?.phone || l.targetId || "—"}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      );
    }

    if (tab === "agendamentos") return renderAppointmentsTab();

    return (
      <>
        <div className="hero-row">
          <div className="welcome-card">
            <div>
              <span className="eyebrow">PAINEL OPERACIONAL</span>
              <h2>Olá, {currentProfile.name.split(" ")[0]}.</h2>
              <p>Acompanhe a agenda de hoje e os próximos atendimentos.</p>
            </div>
            <div className="welcome-vehicle">
              <CarFront size={42} />
              <Plate value={nextAppointment?.plate || "BRA2E19"} compact />
            </div>
          </div>

          <div className="quick-actions">
            {canEditAppointments ? (
              <button onClick={() => setModal({})}>
                <span className="quick-icon"><CalendarCheck2 size={21} /></span>
                <span><strong>Novo agendamento</strong><small>Criar um horário</small></span>
                <Plus size={17} />
              </button>
            ) : (
              <div className="quick-disabled">
                <span className="quick-icon"><CalendarCheck2 size={21} /></span>
                <span><strong>Agenda</strong><small>Perfil somente consulta</small></span>
                <em>Consulta</em>
              </div>
            )}
            <button onClick={() => setTab("vtcall")}>
              <span className="quick-icon"><PhoneCall size={21} /></span>
              <span><strong>VTCall</strong><small>Ramal e configuração</small></span>
              <span className="quick-ready">Ativo</span>
            </button>
            <div className="quick-disabled">
              <span className="quick-icon"><FileText size={21} /></span>
              <span><strong>Coleta de relato</strong><small>Fluxo em evolução</small></span>
              <em>Em breve</em>
            </div>
          </div>
        </div>

        <div className="cards">
          <div className="stat"><span className="stat-icon"><CalendarDays size={18} /></span><div><div className="label">Hoje</div><div className="value">{todayItems.length}</div><div className="meta">agendamentos ativos</div></div></div>
          <div className="stat"><span className="stat-icon"><CheckCircle2 size={18} /></span><div><div className="label">Confirmados</div><div className="value">{confirmed}</div><div className="meta">para hoje</div></div></div>
          <div className="stat"><span className="stat-icon"><ClipboardList size={18} /></span><div><div className="label">Atendidos</div><div className="value">{completed}</div><div className="meta">concluídos hoje</div></div></div>
          <div className="stat"><span className="stat-icon"><Clock3 size={18} /></span><div><div className="label">Próximo horário</div><div className="value">{nextAppointment?.time || "—"}</div><div className="meta">agenda do dia</div></div></div>
        </div>

        <div className="panel">
          <div className="panel-head">
            <div>
              <h2>Agenda semanal</h2>
              <small>{format(start, "dd MMM", { locale: ptBR })} — {format(addDays(start, 6), "dd MMM yyyy", { locale: ptBR })}</small>
            </div>
            <div className="toolbar">
              <button className="btn" onClick={() => setWeekOffset((v) => v - 1)}>Anterior</button>
              <button className="btn" onClick={() => setWeekOffset(0)}>Hoje</button>
              <button className="btn" onClick={() => setWeekOffset((v) => v + 1)}>Próxima</button>
              {canEditAppointments && <button className="btn primary" onClick={() => setModal({})}><Plus size={16} /> Novo</button>}
            </div>
          </div>

          <div className="calendar-wrap">
            <div className="calendar">
              <div className="cal-header">
                <div>Horário</div>
                {days.map((d) => {
                  const date = format(d, "yyyy-MM-dd");
                  const dayCount = appointments.filter((a) => a.date === date && a.status !== "cancelado").length;
                  return (
                    <div key={d.toISOString()}>
                      {format(d, "EEE", { locale: ptBR })}
                      <strong>{format(d, "dd/MM")}</strong>
                      <span className={`day-availability ${availability[date]?.enabled ? "open" : "closed"}`}>{availability[date]?.enabled ? (availability[date]?.slots?.length ? `${availability[date].slots!.length} período${availability[date].slots!.length === 1 ? "" : "s"}` : "Disponível") : "Fechado"}</span>
                      <span className="day-appointment-count">{dayCount === 1 ? "1 coleta" : `${dayCount} coletas`}</span>
                    </div>
                  );
                })}
              </div>

              {calendarHours.map((h) => (
                <div className="cal-row" key={h}>
                  <div className="cal-time">{h}</div>
                  {days.map((d) => {
                    const date = format(d, "yyyy-MM-dd");
                    const items = appointments
                      .filter((a) => a.date === date && a.time === h)
                      .sort((a, b) => (a.assignedToName || a.createdByName || "").localeCompare(b.assignedToName || b.createdByName || ""));
                    return (
                      <div
                        className={`cal-cell ${dateHasTime(availability[date], h, 30) ? "calendar-day-open" : "calendar-day-closed"}`}
                        key={date + h}
                        title={currentProfile.role === "desenvolvedor" || dateHasTime(availability[date], h, 30) ? "Duplo clique para agendar" : "Horário não liberado para novos agendamentos"}
                        onDoubleClick={() => canEditAppointments && (currentProfile.role === "desenvolvedor" || dateHasTime(availability[date], h, 30)) && setModal({ date, time: h })}
                      >
                        {items.map((a) => (
                          <div key={a.id} className={`appointment-card ${a.status}`} onClick={() => openEdit(a)}>
                            <div className="appointment-time">{a.time}</div>
                            <Plate value={a.plate} compact />
                            <span>{a.fullName}</span>
                            <small className="appointment-responsible">Coleta: {a.assignedToName || a.createdByName || "Sem operador"}</small>
                            <small className="appointment-scheduler">Agendado por: {a.createdByName || "—"}</small>
                          </div>
                        ))}
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
        </div>
      </>
    );
  }

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">
          <span className="brand-mark image-mark"><img src="/assets/app-symbol.png" alt="Ícone do aplicativo" /></span>
          <div>
            <strong>Portal Coleta</strong>
            <small>de Relatos</small>
          </div>
        </div>

        <div className="nav">
          <button className={tab === "agenda" ? "active" : ""} onClick={() => setTab("agenda")}><CalendarDays size={18} /> Agenda</button>
          <button className={tab === "agendamentos" ? "active" : ""} onClick={() => setTab("agendamentos")}><ClipboardList size={18} /> Agendamentos</button>
          {canManageAvailability && <button className={tab === "disponibilidade" ? "active" : ""} onClick={() => setTab("disponibilidade")}><CalendarRange size={18} /> Disponibilidade</button>}
          {isManagementRole(currentProfile.role) && <button className={tab === "usuarios" ? "active" : ""} onClick={() => setTab("usuarios")}><Users size={18} /> Usuários</button>}
          {isManagementRole(currentProfile.role) && <button className={tab === "logs" ? "active" : ""} onClick={() => setTab("logs")}><History size={18} /> Logs</button>}
          {isManagementRole(currentProfile.role) && <button className={tab === "sga" ? "active" : ""} onClick={() => setTab("sga")}><Database size={18} /> SGA</button>}
          <button className={tab === "perfil" ? "active" : ""} onClick={() => setTab("perfil")}><UserRound size={18} /> Meu perfil</button>
          <button className={tab === "vtcall" ? "active" : ""} onClick={() => setTab("vtcall")}><PhoneCall size={18} /> VTCall</button>
        </div>

        <div className="sidebar-profile-card" onClick={() => setTab("perfil")}>
          {currentProfile.photoUrl ? (
            <img className="sidebar-profile-photo" src={currentProfile.photoUrl} alt={`Foto de ${currentProfile.name}`} />
          ) : (
            <div className="sidebar-profile-photo sidebar-profile-placeholder">{currentProfile.name?.[0]}</div>
          )}
          <strong>{currentProfile.name}</strong>
          <span>{currentProfile.department || "Departamento não informado"}</span>
        </div>

        <div className="sidebar-bottom">
          <div className="sidebar-session">
            <div>
              <small>Sessão ativa</small>
              <strong>{currentProfile.role === "desenvolvedor" ? "Desenvolvedor" : currentProfile.role}</strong>
            </div>
            <button className="icon-btn sidebar-logout" onClick={logout} title="Sair">
              <LogOut size={16} />
            </button>
          </div>
        </div>
      </aside>

      <main className="main">
        <div className="topbar">
          <div>
            <div className="breadcrumb">Portal Coleta de Relatos</div>
            <h1>{tabLabels[tab]}</h1>
            <p>{format(new Date(), "EEEE, dd 'de' MMMM", { locale: ptBR })}</p>
          </div>
          <div className="top-actions">
            <ThemeToggle />
            <button className="top-user" onClick={() => setTab("perfil")}>
              {currentProfile.photoUrl ? <img className="avatar" src={currentProfile.photoUrl} alt="" /> : <div className="avatar">{currentProfile.name?.[0]}</div>}
              <span>
                <strong>{currentProfile.name}</strong>
                <small>{currentProfile.role === "desenvolvedor" ? "Desenvolvedor" : currentProfile.role}</small>
              </span>
            </button>
          </div>
        </div>

        {renderBody()}
      </main>

      {modal && <AppointmentModal initial={modal.item} defaultDate={modal.date} defaultTime={modal.time} existingAppointments={appointments} availableUsers={users} availableDates={availableDates} availability={availability} developerOverride={currentProfile.role === "desenvolvedor"} readOnly={!canEditAppointments} onClose={() => setModal(null)} onSaved={() => {
        let rangeStart = format(start, "yyyy-MM-dd");
        let rangeEnd = format(addDays(start, 6), "yyyy-MM-dd");
        if (tab === "agendamentos") {
          rangeStart = format(addDays(new Date(), -60), "yyyy-MM-dd");
          rangeEnd = format(addDays(new Date(), 120), "yyyy-MM-dd");
        } else if (tab === "disponibilidade" && availabilityRange) {
          rangeStart = availabilityRange.start;
          rangeEnd = availabilityRange.end;
        }
        loadAppointments(rangeStart, rangeEnd);
      }} />}
    </div>
  );
}
