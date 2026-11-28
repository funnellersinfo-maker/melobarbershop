# AUDITORÍA TÉCNICA — BARBERÍA 1.0 → REINGENIERÍA 2.0

Fecha: 2026-11-28 · Alcance: todo el repositorio (`src/`, `worker-sync/`, `public/`)

---

## 1. ARQUITECTURA ACTUAL

| Capa | Implementación | Observaciones |
| --- | --- | --- |
| Frontend | Next.js 15 (App Router, una sola ruta `/`), React 19, TS, Tailwind 4, shadcn/ui, lucide | Un solo bundle cliente; sin servidor de app |
| Estado | `localStorage` + caché en memoria (`store.ts`) + eventos DOM para refrescar UI | Sin ORM ni base de datos local |
| Sincronización | Cloudflare Worker `worker-sync/` (KV) + cliente `sync.ts` (pull cada 4 s, push con backoff) | Estado completo `{db, admin}` como un solo documento |
| Roles | OWNER / BARBER, permisos por barbero (`permissions`) | Autenticación por clave compartida, sin cuentas de cliente |
| Persistencia adicional | `sw.js` (PWA de la 1.0), notificaciones locales | — |

**Experiencias actuales**: 1) sitio público con wizard de reservas (`PublicView.tsx`), 2) panel por rol (`AppShell` + 18 vistas), 3) IA interna (`assistant.ts`). No existe aplicación del cliente.

---

## 2. PROBLEMAS ENCONTRADOS — CAUSA RAÍZ — ARCHIVOS — RIESGO

### P1 — Cambios del admin no se reflejan en todas partes (crítico)
**Síntomas reportados**: editar un barbero no actualiza su perfil; cambios que no aparecen en la página pública; horarios que no llegan al membrete; servicios/precios desactualizados; calendario individual ≠ calendario general.

**Causa raíz (3 mecanismos encadenados):**

1. **`memDb`/`memAdmin` viven como caché de módulo y solo se invalidan con 3 eventos**: `storage` (otra *pestaña*), `melo:invalidate-cache` (pull del sync) y… nada al escribir en la *misma* pestaña. `mutateDB` muta el objeto en caché y persiste, por lo que el escritor ve el cambio, pero **cualquier componente que haya capturado `db` en un `useMemo`/prop antes de la mutación conserva el objeto viejo** si no re-escucha `melo:db-changed`. Vistas con listeners tardíos o con dependencias de `useMemo` incompletas muestran datos obsoletos.
2. **`useMeloDB()` existe pero no se usa de forma uniforme**: varias vistas leen `getDB()` una sola vez al montar (`PublicView` en `BookingWizard` usa `tick`, pero `BarberPublicProfile`, `ReviewForm` y secciones del footer leen en render). El wizard ya está bien; los perfiles y secciones derivadas no reaccionan en vivo.
3. **El `useMemo` del wizard omite dependencias reales**: `db.services.length`/`db.barbers.length` como deps hace que **renombrar/editar sin cambiar la cantidad** no recalcula (p.ej. precio editado con mismo nº de servicios → slots y tarjetas muestran precio viejo hasta navegar). Mismo patrón en `days`/`slots`.
4. **Datos duplicados sin derivación**: `site.footerHours` es texto libre editado a mano (Settings) y NO se deriva de `availability`/`blockedDates` reales; el hero muestra el horario *editado* aunque la disponibilidad configurada sea otra → «horarios modificados no se reflejan en el membrete».
5. **Ediciones de texto en SettingsView no disparan `melo:db-changed`** inmediato en el mismo render: `saveAdminData` sí persiste y avisa, pero componentes que leen `getAdminData()` al vuelo sin listener no refrescan.

**Archivos**: `src/lib/store.ts` (552-665), `src/components/melo/PublicView.tsx` (60-98), `src/components/melo/SettingsView.tsx`, `src/components/melo/ui.tsx` (134).

**Riesgo**: altos — el usuario ya lo percibe como «datos desactualizados» y es exactamente el bug reportado.

**Solución (2.0)**: fuente única de verdad + invalidación total:
- `footerHours` pasa a **derivarse** de la disponibilidad real (`availability` + `blockedDates`) con override opcional del dueño en un solo lugar (`AdminData.site.footerHoursMode: "AUTO" | "MANUAL"`).
- `getDB()`/`getAdminData()` devuelven siempre el objeto de la caché tras invalidar; `mutateDB`/`saveAdminData` **siempre** disparan `melo:db-changed` (ya lo hacen) y se añade `melo:admin-changed`.
- Se reemplazan los `useMemo` con deps incompletas por `useMeloDB()` + lectura en render (patrón ya existente en `AppShell`).
- Auditoría en UI: tras cada mutación relevante, verificación automática de que las entidades derivadas coinciden.

### P2 — Doble fuente de verdad para «horario visible»
`site.footerHours` (texto libre) vs `availability` (datos reales) vs `booking.hours` (ventana de reserva). Tres lugares, cero derivación. **Solución**: derivación automática + modo manual explícito.

### P3 — Auth de barberos por clave compartida sin hash
`Barber.code` (contraseña) se guarda en texto plano y viaja en cada payload de sync; el panel lo muestra y lo copia. `LoginView` compara en claro. **Riesgo**: alto (cualquier lector del KV tiene las claves). **Solución 2.0**: hash SHA-256 + salt por barbero (mantener login UI igual), migración en vivo al primer login.

### P4 — Ausencia de cuentas de cliente
No existe entidad `clients`; el CRM se infiere de `appointments.clientName`. **Solución**: nueva colección `clients` con teléfono normalizado como identificador.

### P5 — Reseñas sin foto ni moderación rica
`comments` soporta `rating`/`text` (sin foto). El QR por barbero ya existe (`reviewCode`) — se extiende con foto opcional (dataURL comprimido) y cola de moderación con reportes.

### P6 — Fidelización inexistente
Solo niveles de gamificación por servicios completados (sin recompensas canjeables). **Solución**: contadora de visitas completadas (`Appointment.status === "COMPLETED"` + dedupe por día) + recompensas configurables.

### P7 — Membresías inexistentes; finanzas de servicios pendientes sin diferenciar
`payments` mezcla ingreso en caja con servicios por ejecutar. **Solución**: entidad `memberships` (planes + personalizadas) con estado, beneficios y diferenciación contable (cobrado vs ejecutado).

### P8 — Marketing manual
Notificaciones solo a barberos. **Solución**: segmentos + cola de envío + preferencias del cliente.

### P9 — Sincronización: reglas por colección
`COLLECTIONS` con `union:true` (add-only, sin edits/dels remotos) y `barbers/services` reemplazo total. Un barbero que editara su perfil en dos dispositivos podría perder ediciones (reemplazo total). **Riesgo**: medio. **Solución**: mantener estrategia actual (dueño edita en un lugar) + documentar; añadir `updatedAt` para desempate futuro.

### P10 — Rutas API inexistentes (por diseño)
No hay `src/app/api/*`: todo es cliente + Worker de estado. No hay endpoints que «no están conectados» — la percepción de «rutas API desconectadas» viene de P1 (UI no refresca), no de rutas rotas.

---

## 3. FUNCIONALIDADES REUTILIZABLES (auditadas ✓)
- **Booking engine** (`engines/booking.ts`): slots, solapamientos, duplicados, bloqueos — sólido, se reutiliza tal cual.
- **Finance engine** (`engines/finance.ts`): comisiones, liquidaciones, caja.
- **Sync multi-dispositivo** (`sync.ts` + Worker): merge por colecciones — se extiende, no se rompe.
- **Reseñas 1.0**: `comments.rating` + `reviewCode` + QR (entregado en el turno anterior) — base del módulo 2.0.
- **IA interna** (`assistant.ts`): auditoría de comandos — se reutiliza.
- **PWA/sw, notificaciones locales, catálogo, agenda, reportes** — operativos.

---

## 4. PLAN DE EJECUCIÓN (10 etapas → implementación en curso)

| # | Etapa | Cambios |
| --- | --- | --- |
| 1 | Auditoría | este informe |
| 2 | Estructural | nuevas entidades + derivación de horarios + fixes de caché (P1/P2) + hash de claves (P3) |
| 3 | Auth cliente | OTP por WhatsApp (deep-link `whatsapp://` + código mostrado), sesión persistente |
| 4 | App cliente | PWA instalable, tema claro/oscuro, nav superior carrusel: Promos / Calendario / Historial / Beneficios / Catálogo |
| 5 | Portal público | rediseño premium (texturas barbería, motion) conservando contenido comercial |
| 6 | Barberos | servicios propios, permisos granulares, visibilidad central total |
| 7 | Reseñas | foto opcional + moderación |
| 8 | Fidelización + membresías + vitrina | entidades + UI cliente + panel |
| 9 | Marketing | segmentos + push (Web Push API) + internas |
| 10 | Pruebas e2e + deploy + informe final | navegador real en producción |

**Restricciones conocidas** (sin intervención humana no posible): envío real de SMS/WhatsApp API (se usa deep-link con código en pantalla), pasarela de pagos real (se registra intención + pago en caja), Web Push (requiere VAPID keys del dueño; fallback interno in-app).
