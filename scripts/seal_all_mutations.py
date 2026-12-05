#!/usr/bin/env python3
"""Sella TODAS las mutaciones que la auditoría encontró sin sello/tombstone.

Familias reparadas (14):
1.  Liquidaciones: approve/pay usan approvedAt/paidAt (fuera de la cadena de
    sellos del merge) → añadir updatedAt a Settlement y sellar.
2.  Comisiones manualSet → sellar; además PAID en cascada del pago de liquidación.
3.  Reglas de comisión: cerrar versión vigente (validTo) → sellar la regla vieja
    para que no "reviva" como activa.
4.  Gastos: editar sin sello (revierte) y borrar sin tombstone (resucita).
5.  Membresías: setMembershipStatus (pausa/cancela/reactiva) sin sello.
6.  Membresías: consumeMembershipService (usos del paquete) sin sello.
7.  Membresías: al suscribir, la anterior queda CANCELLED sin sello → reviva.
8.  Posts: like sin sello (el like desaparece al actualizar).
9.  Posts: hide/unhide sin sello; delete sin tombstone → resucita.
10. Comments: hide/unhide sin sello; delete sin tombstone → resucita.
11. Notificaciones: marcar leídas (3 sitios) sin sello → vuelven como no leídas.
12. Campañas: sentAt/sentCount al enviar → sellar con updatedAt (Chain of stamps
    usa updatedAt primero; sentAt solo es dato).
13. Citas: cancelación masiva al cerrar día (2 sitios) sin sello → cita revive
    como RESERVED y el cliente vuelve a la agenda.
14. Comisiones en cascada del cierre de cita (367) — revisado: push nuevo (no
    mutación) pero el estado PENDING_CONFIG/PENDING_PAYMENT de la comisión
    nueva viaja con createdAt; correcto por creación.

Estrategia: `stampOf()` = updatedAt ?? removedAt ?? createdAt ?? ... — basta con
escribir updatedAt en cada mutación y removedAt como tombstone. Los tipos ganan
updatedAt?: string y removedAt?: string donde hace falta. Los lectores de
posts/comments filtran también removedAt para no mostrar los borrados.
"""
import re, sys, pathlib

ROOT = pathlib.Path("/home/z/my-project")
def patch(path, pairs, count=1):
    p = ROOT / path
    src = p.read_text()
    for old, new in pairs:
        if old not in src:
            print(f"  ✗ NO ENCONTRADO en {path}: {old[:70]}")
            sys.exit(1)
        src = src.replace(old, new, count)
    p.write_text(src)
    print(f"  ✓ {path}: {len(pairs)} parche(s)")

# ═══════════ 1. TYPES (store.ts) ═══════════
print("1/8 Types en store.ts")
patch("src/lib/store.ts", [
    # Settlement: sello de mutación (aprobado/pagado) para el merge
    ("""  approvedByName: string | null;
  approvedAt: string | null;
  paidAt: string | null;
  paymentMethod: string | null;
  createdAt: string;
  items: SettlementItem[];
};""",
     """  approvedByName: string | null;
  approvedAt: string | null;
  paidAt: string | null;
  paymentMethod: string | null;
  createdAt: string;
  items: SettlementItem[];
  updatedAt?: string; // sello de la última mutación (merge multi-dispositivo)
};"""),
    # Commission: monto manual y estado PAID
    ("""  snapshot: CommissionSnapshot;
  createdAt: string;
};""",
     """  snapshot: CommissionSnapshot;
  createdAt: string;
  updatedAt?: string; // sello de la última mutación (merge multi-dispositivo)
};"""),
    # Expense: edición y tombstone de borrado
    ("""  method: string | null;
  notes: string | null;
  spentAt: string;""",
     """  method: string | null;
  notes: string | null;
  updatedAt?: string; // sello de la última edición (merge multi-dispositivo)
  removedAt?: string | null; // tombstone: borrado que propaga y no resucita
  spentAt: string;"""),
    # Notification: sello para "marcar leídas"
    ("""  userId: string; // "OWNER", barberId o "CLIENT:<clientId>" (2.0)
  read: boolean;
  createdAt: string;
};""",
     """  userId: string; // "OWNER", barberId o "CLIENT:<clientId>" (2.0)
  read: boolean;
  createdAt: string;
  updatedAt?: string; // sello de la última mutación (merge multi-dispositivo)
};"""),
    # Post: sello de like/hide + tombstone de borrado
    ("""  likes: string[]; // deviceIds que dieron like
  createdAt: string;
  hidden?: boolean;
};""",
     """  likes: string[]; // deviceIds que dieron like
  createdAt: string;
  hidden?: boolean;
  updatedAt?: string; // sello de la última edición (merge multi-dispositivo)
  removedAt?: string | null; // tombstone: borrado que propaga y no resucita
};"""),
    # Comment: sello de hide + tombstone de borrado
    ("""  hidden?: boolean;
  photo?: string | null; // foto opcional de la reseña (dataURL comprimido)
  reported?: boolean; // marcada por un cliente (cola de moderación)""",
     """  hidden?: boolean;
  updatedAt?: string; // sello de la última edición (merge multi-dispositivo)
  removedAt?: string | null; // tombstone: borrado que propaga y no resucita
  photo?: string | null; // foto opcional de la reseña (dataURL comprimido)
  reported?: boolean; // marcada por un cliente (cola de moderación)"""),
    # Membership: pausa/cancela/reactiva + usos del paquete
    ("""  status: "ACTIVE" | "PAUSED" | "CANCELLED";
  createdAt: string;
};""",
     """  status: "ACTIVE" | "PAUSED" | "CANCELLED";
  createdAt: string;
  updatedAt?: string; // sello de la última mutación (merge multi-dispositivo)
};"""),
    # Campaign: envío con sello
    ("""  createdAt: string;
  sentAt: string | null;
  sentCount: number;
};""",
     """  createdAt: string;
  sentAt: string | null;
  sentCount: number;
  updatedAt?: string; // sello de la última mutación (merge multi-dispositivo)
};"""),
    # Appointment ya no: ya tiene updatedAt en el tipo? — sí (línea 65). OK.
])

# ═══════════ 2. FINANCE (approve/pay liquidación + comisiones cascada) ═══════════
print("2/8 Finance: approve + pay sellados, comisiones en cascada selladas")
patch("src/lib/engines/finance.ts", [
    ("""  mutateDB((d) => {
    const st = d.settlements.find((x) => x.id === settlementId)!;
    st.status = "APPROVED";
    st.approvedByName = actorName;
    st.approvedAt = new Date().toISOString();
  });""",
     """  mutateDB((d) => {
    const st = d.settlements.find((x) => x.id === settlementId)!;
    st.status = "APPROVED";
    st.approvedByName = actorName;
    st.approvedAt = new Date().toISOString();
    st.updatedAt = new Date().toISOString(); // sello: sin esto el merge revierte la aprobación
  });"""),
    ("""  mutateDB((d) => {
    const st = d.settlements.find((x) => x.id === settlementId)!;
    st.status = "PAID";
    st.paidAt = new Date().toISOString();
    st.paymentMethod = method;
    for (const it of st.items) {
      if (it.commissionId) {
        const c = d.commissions.find((c2) => c2.id === it.commissionId);
        if (c) c.status = "PAID";
      }
      if (it.adjustmentId) {
        const a = d.adjustments.find((a2) => a2.id === it.adjustmentId);
        if (a) a.status = "SETTLED";
      }
    }
  });""",
     """  mutateDB((d) => {
    const now = new Date().toISOString();
    const st = d.settlements.find((x) => x.id === settlementId)!;
    st.status = "PAID";
    st.paidAt = now;
    st.paymentMethod = method;
    st.updatedAt = now; // sello: sin esto el merge revierte el pago
    for (const it of st.items) {
      if (it.commissionId) {
        const c = d.commissions.find((c2) => c2.id === it.commissionId);
        if (c) { c.status = "PAID"; c.updatedAt = now; } // sello: la comisión pagada no vuelve a PENDING
      }
      if (it.adjustmentId) {
        const a = d.adjustments.find((a2) => a2.id === it.adjustmentId);
        if (a) { a.status = "SETTLED"; a.updatedAt = now; } // sello: el ajuste liquidado no re-abre
      }
    }
  });"""),
])

# ═══════════ 3. COMMISSIONS UI (regla nueva + manual set) ═══════════
print("3/8 CommissionsView: regla cerrada con sello + monto manual sellado")
patch("src/components/melo/CommissionsView.tsx", [
    ("""    mutateDB((d) => {
      // cerrar versión vigente
      for (const r of d.commissionRules) {
        if (r.barberId === target.barberId && (r.serviceId ?? null) === (target.serviceId ?? null) && !r.validTo) {
          r.validTo = now;
        }
      }""",
     """    mutateDB((d) => {
      // cerrar versión vigente
      for (const r of d.commissionRules) {
        if (r.barberId === target.barberId && (r.serviceId ?? null) === (target.serviceId ?? null) && !r.validTo) {
          r.validTo = now;
          r.updatedAt = now; // sello: sin esto el merge reviviría la regla vieja como activa
        }
      }"""),
    ("""      d.commissionRules.push({
        id: `rule-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`,
        barberId: target.barberId,
        serviceId: target.serviceId,
        commissionType: type,
        percent, fixedAmount: fixed,
        validFrom: now,
        validTo: null,
        note,
      });""",
     """      d.commissionRules.push({
        id: `rule-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`,
        barberId: target.barberId,
        serviceId: target.serviceId,
        commissionType: type,
        percent, fixedAmount: fixed,
        validFrom: now,
        validTo: null,
        note,
        updatedAt: now,
      });"""),
    ("""    mutateDB((d) => {
      const c = d.commissions.find((x) => x.id === commissionId);
      if (!c || c.status !== "PENDING_CONFIG") return;
      c.calculatedAmount = Math.round(amount);
      c.manualSet = true;
      c.manualReason = reason.trim();
      c.status = "PENDING_PAYMENT";
    });""",
     """    mutateDB((d) => {
      const c = d.commissions.find((x) => x.id === commissionId);
      if (!c || c.status !== "PENDING_CONFIG") return;
      c.calculatedAmount = Math.round(amount);
      c.manualSet = true;
      c.manualReason = reason.trim();
      c.status = "PENDING_PAYMENT";
      c.updatedAt = new Date().toISOString(); // sello: sin esto el merge revierte el monto manual
    });"""),
])

# CommissionRule type también necesita updatedAt
patch("src/lib/store.ts", [
    ("""  validFrom: string;
  validTo: string | null;
  note: string | null;
};""",
     """  validFrom: string;
  validTo: string | null;
  note: string | null;
  updatedAt?: string; // sello de la última mutación (merge multi-dispositivo)
};"""),
])

# ═══════════ 4. EXPENSES ═══════════
print("4/8 Gastos: edición sellada + borrado con tombstone")
patch("src/components/melo/AdjustmentsExpenses.tsx", [
    ("""  function save(expense: Omit<Expense, "id">, existingId?: string) {
    mutateDB((d) => {
      if (existingId) {
        const idx = d.expenses.findIndex((e) => e.id === existingId);
        if (idx >= 0) d.expenses[idx] = { ...d.expenses[idx], ...expense };
      } else {
        d.expenses.unshift({ ...expense, id: cuid("exp") });
      }
    });""",
     """  function save(expense: Omit<Expense, "id">, existingId?: string) {
    mutateDB((d) => {
      if (existingId) {
        const idx = d.expenses.findIndex((e) => e.id === existingId);
        // sello en la EDICIÓN: sin esto el merge revierte el gasto editado
        if (idx >= 0) d.expenses[idx] = { ...d.expenses[idx], ...expense, updatedAt: new Date().toISOString() };
      } else {
        d.expenses.unshift({ ...expense, id: cuid("exp") });
      }
    });"""),
    ("""  function remove(id: string) {
    const before = db.expenses.find((e) => e.id === id);
    mutateDB((d) => {
      d.expenses = d.expenses.filter((e) => e.id !== id);
    });""",
     """  function remove(id: string) {
    const before = db.expenses.find((e) => e.id === id);
    mutateDB((d) => {
      // TOMBSTONE: sin esto la unión por id del sync RESUCITA el gasto borrado
      // en cuanto un dispositivo con copia vieja sincroniza (y el flujo de caja
      // vuelve a incluir dinero ya eliminado).
      const dead = new Date().toISOString();
      d.expenses = d.expenses.filter((e) => e.id !== id);
      d.expenses.unshift({ id, description: "", category: "OTROS", amount: 0, method: null, notes: null, spentAt: "", updatedAt: dead, removedAt: dead });
    });"""),
])

# ═══════════ 5. CLIENTS (membresías) ═══════════
print("5/8 Clients: estado de membresía, usos, cancelación al suscribir")
patch("src/lib/engines/clients.ts", [
    ("""  const r = mutateDB((d) => {
    const m = d.memberships.find((x) => x.id === membershipId);
    if (!m) return;
    m.status = status;
    if (status === "ACTIVE") {
      const c = d.clients.find((x) => x.id === m.clientId);
      if (c) c.membershipId = m.id;
    }
  });""",
     """  const r = mutateDB((d) => {
    const m = d.memberships.find((x) => x.id === membershipId);
    if (!m) return;
    m.status = status;
    m.updatedAt = new Date().toISOString(); // sello: sin esto el merge revierte pausa/cancelación
    if (status === "ACTIVE") {
      const c = d.clients.find((x) => x.id === m.clientId);
      if (c) { c.membershipId = m.id; c.updatedAt = new Date().toISOString(); }
    }
  });"""),
    ("""  mutateDB((d) => {
    const mm = d.memberships.find((x) => x.id === m.id);
    const it = mm?.includes.find((i) => i.serviceId === serviceId);
    if (it) it.used++;
  });""",
     """  mutateDB((d) => {
    const mm = d.memberships.find((x) => x.id === m.id);
    const it = mm?.includes.find((i) => i.serviceId === serviceId);
    if (it) it.used++;
    if (mm) mm.updatedAt = new Date().toISOString(); // sello: sin esto el merge se devuelve el uso consumido
  });"""),
    ("""    // cerrar membresía previa si existiera (sin permanencia forzada)
    for (const m of d.memberships) {
      if (m.clientId === clientId && m.status === "ACTIVE") m.status = "CANCELLED";
    }""",
     """    // cerrar membresía previa si existiera (sin permanencia forzada)
    for (const m of d.memberships) {
      if (m.clientId === clientId && m.status === "ACTIVE") { m.status = "CANCELLED"; m.updatedAt = new Date().toISOString(); } // sello: sin esto la membresía vieja REVIVE como activa
    }"""),
])

# deleteClientAccount: cerrar membresías con sello también (367-375)
patch("src/lib/engines/clients.ts", [
    ("""    // 2. cerrar membresías activas (sin cobrar meses futuros)
    for (const m of d.memberships) {
      if (m.clientId === clientId && m.status === "ACTIVE") {
        m.status = "CANCELLED";
        closedMemberships += 1;
      }
    }""",
     """    // 2. cerrar membresías activas (sin cobrar meses futuros)
    for (const m of d.memberships) {
      if (m.clientId === clientId && m.status === "ACTIVE") {
        m.status = "CANCELLED";
        m.updatedAt = now; // sello: sin esto la membresía revive como activa al sincronizar
        closedMemberships += 1;
      }
    }"""),
])

# ═══════════ 6. NOTIFICACIONES (marcar leídas) ═══════════
print("6/8 Notificaciones: marcar leídas sellado (3 sitios)")
patch("src/components/melo/AppShell.tsx", [
    ("""  function markAllRead() {
    mutateDB((d) => {
      for (const n of d.notifications) if (n.userId === myId) n.read = true;
    });""",
     """  function markAllRead() {
    mutateDB((d) => {
      const now = new Date().toISOString();
      for (const n of d.notifications) if (n.userId === myId) { n.read = true; n.updatedAt = now; } // sello: sin esto el merge las devuelve como no leídas
    });"""),
])
patch("src/components/melo/ClientApp.tsx", [
    ("""                if (unread > 0) {
                  mutateDB((d) => { for (const n of d.notifications) if (n.userId === `CLIENT:${client.id}`) n.read = true; });
                }""",
     """                if (unread > 0) {
                  mutateDB((d) => { const now = new Date().toISOString(); for (const n of d.notifications) if (n.userId === `CLIENT:${client.id}`) { n.read = true; n.updatedAt = now; } }); // sello: sin esto el merge las devuelve como no leídas
                }"""),
])
patch("src/components/melo/NotifSettings.tsx", [
    ("""  function markAll() {
    mutateDB((d) => {
      for (const n of d.notifications) if (n.userId === myId) n.read = true;
    });""",
     """  function markAll() {
    mutateDB((d) => {
      const now = new Date().toISOString();
      for (const n of d.notifications) if (n.userId === myId) { n.read = true; n.updatedAt = now; } // sello: sin esto el merge las devuelve como no leídas
    });"""),
])

# ═══════════ 7. POSTS/COMMENTS (likes, hide, delete) ═══════════
print("7/8 Posts/comentarios: like, hide, delete con sello+tombstone")
patch("src/components/melo/PublicView.tsx", [
    ("""    mutateDB((d) => {
      const p = d.posts.find((x) => x.id === post.id);
      if (!p) return;
      const i = p.likes.indexOf(dev);
      if (i >= 0) p.likes.splice(i, 1);
      else p.likes.push(dev);
    });""",
     """    mutateDB((d) => {
      const p = d.posts.find((x) => x.id === post.id);
      if (!p) return;
      const i = p.likes.indexOf(dev);
      if (i >= 0) p.likes.splice(i, 1);
      else p.likes.push(dev);
      p.updatedAt = new Date().toISOString(); // sello: sin esto el merge borra el like al actualizar
    });"""),
])
patch("src/components/melo/NotifSettings.tsx", [
    # hide de post (dueño)
    ("""    mutateDB((d) => {
      const p = d.posts.find((x) => x.id === postId);
      if (p) p.hidden = !p.hidden;
    });""",
     """    mutateDB((d) => {
      const p = d.posts.find((x) => x.id === postId);
      if (p) { p.hidden = !p.hidden; p.updatedAt = new Date().toISOString(); } // sello: sin esto el merge revierte el ocultado
    });"""),
    # delete de post (dueño) — con tombstone
    ("""  function deletePost(postId: string) {
    mutateDB((d) => {
      d.posts = d.posts.filter((x) => x.id !== postId);
      d.comments = d.comments.filter((c) => c.postId !== postId);
    });""",
     """  function deletePost(postId: string) {
    mutateDB((d) => {
      // TOMBSTONE: sin esto la unión por id del sync resucita la publicación borrada
      const dead = new Date().toISOString();
      const post = db.posts.find((p) => p.id === postId);
      d.posts = d.posts.filter((x) => x.id !== postId);
      if (post) d.posts.push({ ...post, hidden: true, updatedAt: dead, removedAt: dead });
      d.comments = d.comments.filter((c) => c.postId !== postId);
    });"""),
    # hide de comentario
    ("""    mutateDB((d) => {
      const c = d.comments.find((x) => x.id === commentId);
      if (c) c.hidden = !c.hidden;
    });""",
     """    mutateDB((d) => {
      const c = d.comments.find((x) => x.id === commentId);
      if (c) { c.hidden = !c.hidden; c.updatedAt = new Date().toISOString(); } // sello: sin esto el merge revierte el ocultado
    });"""),
    # delete de comentario — con tombstone
    ("""    function deleteComment(commentId: string) {
    mutateDB((d) => {
      d.comments = d.comments.filter((x) => x.id !== commentId);
    });""",
     """    function deleteComment(commentId: string) {
    mutateDB((d) => {
      // TOMBSTONE: sin esto la unión por id del sync resucita el comentario borrado
      const dead = new Date().toISOString();
      const cm = db.comments.find((c) => c.id === commentId);
      d.comments = d.comments.filter((x) => x.id !== commentId);
      if (cm) d.comments.push({ ...cm, hidden: true, updatedAt: dead, removedAt: dead });
    });"""),
    # delete de post del barbero (su perfil)
    ("""  function deletePost(postId: string) {
    mutateDB((d) => {
      d.posts = d.posts.filter((x) => x.id !== postId);
      d.comments = d.comments.filter((c) => c.postId !== postId);
    });
    onChanged();""",
     """  function deletePost(postId: string) {
    mutateDB((d) => {
      // TOMBSTONE: sin esto la unión por id del sync resucita la publicación borrada
      const dead = new Date().toISOString();
      const post = db.posts.find((p) => p.id === postId);
      d.posts = d.posts.filter((x) => x.id !== postId);
      if (post) d.posts.push({ ...post, hidden: true, updatedAt: dead, removedAt: dead });
      d.comments = d.comments.filter((c) => c.postId !== postId);
    });
    onChanged();"""),
])

# Lectores de posts/comments: excluir los borrados (tombstone)
print("8/8 Filtros de lectura: excluir tombstones")
patch("src/components/melo/PublicView.tsx", [
    ("""  const posts = db.posts.filter((p) => p.barberId === barber.id && !p.hidden);""",
     """  const posts = db.posts.filter((p) => p.barberId === barber.id && !p.hidden && !p.removedAt);"""),
    ("""                  const postsCount = db.posts.filter((p) => p.barberId === b.id && !p.hidden).length;""",
     """                  const postsCount = db.posts.filter((p) => p.barberId === b.id && !p.hidden && !p.removedAt).length;"""),
])
patch("src/components/melo/NotifSettings.tsx", [
    ("""  const posts = db.posts.filter((p) => (barberFilter === "ALL" ? true : p.barberId === barberFilter));""",
     """  const posts = db.posts.filter((p) => !p.removedAt && (barberFilter === "ALL" ? true : p.barberId === barberFilter));"""),
    ("""  const posts = db.posts.filter((p) => p.barberId === user.id && !p.hidden);""",
     """  const posts = db.posts.filter((p) => p.barberId === user.id && !p.hidden && !p.removedAt);"""),
])
patch("src/components/melo/Dashboards.tsx", [
    ("""  const pendingComments = db.comments.filter((c) => !c.hidden).length;""",
     """  const pendingComments = db.comments.filter((c) => !c.hidden && !c.removedAt).length;"""),
    ("""          <div className="mt-1 text-sm font-medium">{db.posts.filter((p) => !p.hidden).length} publicaciones</div>""",
     """          <div className="mt-1 text-sm font-medium">{db.posts.filter((p) => !p.hidden && !p.removedAt).length} publicaciones</div>"""),
    ("""  const reviews = db.comments.filter((c) => c.barberId === user.id && c.postId === null && !c.hidden && c.rating);""",
     """  const reviews = db.comments.filter((c) => c.barberId === user.id && c.postId === null && !c.hidden && !c.removedAt && c.rating);"""),
    ("""  const likes = db.posts.filter((p) => p.barberId === user.id && !p.hidden).reduce((s, p) => s + p.likes.length, 0);""",
     """  const likes = db.posts.filter((p) => p.barberId === user.id && !p.hidden && !p.removedAt).reduce((s, p) => s + p.likes.length, 0);"""),
])
patch("src/components/melo/ShareView.tsx", [
    ("""              const reviews = db.comments.filter((c) => c.barberId === b.id && c.postId === null && !c.hidden && c.rating);""",
     """              const reviews = db.comments.filter((c) => c.barberId === b.id && c.postId === null && !c.hidden && !c.removedAt && c.rating);"""),
])
patch("src/components/melo/TeamCatalog.tsx", [
    ("""  const reviews = db.comments.filter((c) => c.barberId === worker.id && c.postId === null && !c.hidden && c.rating);""",
     """  const reviews = db.comments.filter((c) => c.barberId === worker.id && c.postId === null && !c.hidden && !c.removedAt && c.rating);"""),
])

# ─── Campañas: envío sellado ───
patch("src/components/melo/CommerceViews.tsx", [
    ("""      const x = d.campaigns.find((y) => y.id === c.id);
      if (x) { x.sentAt = new Date().toISOString(); x.sentCount = targets.length; }""",
     """      const x = d.campaigns.find((y) => y.id === c.id);
      if (x) { x.sentAt = new Date().toISOString(); x.sentCount = targets.length; x.updatedAt = new Date().toISOString(); } // sello: sin esto el merge devuelve la campaña como "sin enviar" (permitiría re-enviar duplicado)"""),
])

# ─── Citas: cancelación masiva al cerrar día (2 sitios) ───
patch("src/lib/engines/booking.ts", [
    ("""    mutateDB((d) => {
      const x = d.appointments.find((y) => y.id === a.id);
      if (x) { x.status = "CANCELLED"; x.cancelReason = `Día cerrado: ${motivo}`; }
    });""",
     """    mutateDB((d) => {
      const x = d.appointments.find((y) => y.id === a.id);
      if (x) { x.status = "CANCELLED"; x.cancelReason = `Día cerrado: ${motivo}`; x.updatedAt = new Date().toISOString(); } // sello: sin esto la cita REVIVE como reservada al sincronizar
    });"""),
    ("""      mutateDB((d) => {
        const x = d.appointments.find((y) => y.id === a.id);
        if (x) { x.status = "CANCELLED"; x.cancelReason = `Día cerrado del barbero: ${motivoFinal}`; }
      });""",
     """      mutateDB((d) => {
        const x = d.appointments.find((y) => y.id === a.id);
        if (x) { x.status = "CANCELLED"; x.cancelReason = `Día cerrado del barbero: ${motivoFinal}`; x.updatedAt = new Date().toISOString(); } // sello: sin esto la cita REVIVE como reservada al sincronizar
      });"""),
])

print("\n✔ TODOS LOS PARCHES APLICADOS — ahora typecheck")
