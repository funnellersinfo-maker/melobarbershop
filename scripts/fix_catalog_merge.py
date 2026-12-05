#!/usr/bin/env python3
"""Fix de raíz: los cambios de catálogo (servicios/equipo) REVIVEN o se PIERDEN
en el merge. Reproducido con el mergeStates real (scripts/test-catalog-merge.js):

  caso 2 — el dispositivo del dueño edita un servicio SIN sello, sube, y el
  pull de 4s después (con __wins=false) REEMPLAZA services/barbers enteros por
  la copia del servidor: la edición se revierte a los 4 segundos y el dueño
  ve "no guarda".

Causa estructural: barbers/services tenían union:false (reemplazo ciego por
__wins), en lugar del merge por id+sello que ya usan las citas. Con
union:false, CUALQUIER pull en un dispositivo "tranquilo" descarta su propio
catálogo local — y al no sellar las mutaciones, un merge por id tampoco
hubiera sabido quién era más nuevo.

Fix (4 capas):
1. Service/Barber ganan updatedAt? (sello) y removedAt? (tombstone).
2. mergeStates: services/barbers pasan a union:true → merge por id+sello;
   el catálogo editado aquí SIEMPRE sobrevive; el borrado viaja como
   tombstone y no resucita desde una copia vieja del servidor.
3. TODAS las mutaciones de catálogo sellan updatedAt:
   saveService, WorkerProfile.save, NewWorkerDialog, IA (activar/desactivar/
   eliminar servicios y barberos, 8 sitios).
4. Los borrados físicos dejan tombstone removedAt; los lectores (sitio
   público, agenda, autorizaciones) filtran removedAt para no mostrar ni
   autorizar lo eliminado.

Después de esto: editar precio/nombre/estado de un servicio o barbero se ve
en la plataforma pública en <4s (poll) y NUNCA se revierte.
"""
import re, sys, pathlib

ROOT = pathlib.Path("/home/z/my-project")
def patch(path, pairs, count=1):
    p = ROOT / path
    src = p.read_text()
    for old, new in pairs:
        if new in src:
            print(f"  = ya aplicado en {path}")
            continue
        if old not in src:
            print(f"  ✗ NO ENCONTRADO en {path}: {old[:70]}")
            sys.exit(1)
        src = src.replace(old, new, count)
        p.write_text(src)
        print(f"  ✓ {path}")

# ─── 1. tipos: sello + tombstone ───
patch("src/lib/store.ts", [
    ("""export type Barber = {
  id: string;
  name: string;""",
     """export type Barber = {
  id: string;
  name: string;"""),
    ("""  reminderLeadMin?: number;
  createdAt: string;
};""",
     """  reminderLeadMin?: number;
  createdAt: string;
  updatedAt?: string; // 2.4 sello: la edición del perfil/equipo sobrevive el merge por id
  removedAt?: string | null; // 2.4 tombstone: barbero eliminado — no resucita al sincronizar
};"""),
    ("""export type Service = {
  id: string;
  name: string;
  description: string;
  price: number;
  durationMin: number;
  active: boolean;
  sortOrder: number;
};""",
     """export type Service = {
  id: string;
  name: string;
  description: string;
  price: number;
  durationMin: number;
  active: boolean;
  sortOrder: number;
  updatedAt?: string; // 2.4 sello: el cambio de precio/nombre/estado persiste al sincronizar
  removedAt?: string | null; // 2.4 tombstone: servicio eliminado — no resucita ni aparece en la pública
};"""),
])

# ─── 2. merge por id (union) en lugar de reemplazo ciego ───
patch("src/lib/sync.ts", [
    ("""  // reemplazo: el dueño edita el catálogo/equipo en un solo lugar a la vez
  { key: "barbers", union: false },
  { key: "services", union: false },""",
     """  // 2.4: catálogo/equipo también por id+sello (antes reemplazo ciego: el pull
  // de un dispositivo tranquilo DESCARTABA su propia edición subida 4s antes —
  // bug "no guarda los cambios"). Con union, la edición sellada SIEMPRE viaja;
  // el borrado viaja como tombstone removedAt y no resucita.
  { key: "barbers", union: true },
  { key: "services", union: true },"""),
])

# ─── 3. sellar TODAS las mutaciones de catálogo ───
# saveService (TeamCatalog)
patch("src/components/melo/TeamCatalog.tsx", [
    ("""    const { saved } = mutateDB((d) => {
      if (existingId) {
        const idx = d.services.findIndex((s) => s.id === existingId);
        if (idx >= 0) d.services[idx] = { ...d.services[idx], ...data };
      } else {
        d.services.push({ ...data, id: cuid("svc") });
      }
    });""",
     """    const now = new Date().toISOString(); // sello: SIN esto el merge por id descarta la edición (bug "no guarda")
    const { saved } = mutateDB((d) => {
      if (existingId) {
        const idx = d.services.findIndex((s) => s.id === existingId);
        if (idx >= 0) d.services[idx] = { ...d.services[idx], ...data, updatedAt: now };
      } else {
        d.services.push({ ...data, id: cuid("svc"), updatedAt: now });
      }
    });"""),
    # WorkerProfile.save (perfil del barbero)
    ("""      mutateDB((d) => {
        const b = d.barbers.find((x) => x.id === worker.id);
        if (!b) return;
        b.name = name.trim() || b.name;
        b.bio = bio.trim();
        b.specialty = specialty.trim();
        b.phone = phone || null;
        b.active = active;
        b.code = code.trim().toUpperCase();
        b.photo = photo;
        b.permissions = perms;
      });""",
     """      const now = new Date().toISOString(); // sello: sin esto el merge descarta la edición del perfil
      mutateDB((d) => {
        const b = d.barbers.find((x) => x.id === worker.id);
        if (!b) return;
        b.name = name.trim() || b.name;
        b.bio = bio.trim();
        b.specialty = specialty.trim();
        b.phone = phone || null;
        b.active = active;
        b.code = code.trim().toUpperCase();
        b.photo = photo;
        b.permissions = perms;
        b.updatedAt = now;
      });"""),
    # NewWorkerDialog: sello al crear
    ("""        d.barbers.push({
          id,
          name: name.trim(),""",
     """        d.barbers.push({
          id,
          updatedAt: new Date().toISOString(), // sello de creación (merge por id)
          name: name.trim(),"""),
])

# IA: 8 mutaciones de catálogo sin sello
patch("src/lib/engines/assistant.ts", [
    ("""          mutateDB((d) => { const s = d.services.find((x) => x.id === isService.id); if (s) s.active = false; });
          audit("SERVICE", isService.id, "DEACTIVATE", "IA interna", null, null);""",
     """          mutateDB((d) => { const s = d.services.find((x) => x.id === isService.id); if (s) { s.active = false; s.updatedAt = new Date().toISOString(); } }); // sello: sin esto el merge revive el servicio activo
          audit("SERVICE", isService.id, "DEACTIVATE", "IA interna", null, null);"""),
    ("""          mutateDB((d) => { const s = d.services.find((x) => x.id === isService.id); if (s) s.active = true; });
          audit("SERVICE", isService.id, "ACTIVATE", "IA interna", null, null);""",
     """          mutateDB((d) => { const s = d.services.find((x) => x.id === isService.id); if (s) { s.active = true; s.updatedAt = new Date().toISOString(); } }); // sello
          audit("SERVICE", isService.id, "ACTIVATE", "IA interna", null, null);"""),
    ("""          mutateDB((d) => { const s = d.services.find((x) => x.id === isService.id); if (s) s.active = false; });
          audit("SERVICE", isService.id, "DEACTIVATE", "IA interna", null, { motivo: "eliminar con historial" });""",
     """          mutateDB((d) => { const s = d.services.find((x) => x.id === isService.id); if (s) { s.active = false; s.updatedAt = new Date().toISOString(); } }); // sello
          audit("SERVICE", isService.id, "DEACTIVATE", "IA interna", null, { motivo: "eliminar con historial" });"""),
    ("""        mutateDB((d) => {
          d.services = d.services.filter((x) => x.id !== isService.id);
          for (const k of Object.keys(d.barberServices)) if (k.endsWith(`:${isService.id}`)) delete d.barberServices[k];
        });""",
     """        const dead = new Date().toISOString();
        mutateDB((d) => {
          // tombstone: el servicio eliminado NO resucita desde una copia vieja del servidor
          const x = d.services.find((s) => s.id === isService.id);
          if (x) { x.removedAt = dead; x.updatedAt = dead; x.active = false; }
          for (const k of Object.keys(d.barberServices)) if (k.endsWith(`:${isService.id}`)) delete d.barberServices[k];
        });"""),
    ("""          mutateDB((d) => { const b = d.barbers.find((x) => x.id === isBarber.id); if (b) b.active = false; });
          audit("USER", isBarber.id, "DEACTIVATE", "IA interna", null, null);""",
     """          mutateDB((d) => { const b = d.barbers.find((x) => x.id === isBarber.id); if (b) { b.active = false; b.updatedAt = new Date().toISOString(); } }); // sello
          audit("USER", isBarber.id, "DEACTIVATE", "IA interna", null, null);"""),
    ("""          mutateDB((d) => { const b = d.barbers.find((x) => x.id === isBarber.id); if (b) b.active = true; });
          audit("USER", isBarber.id, "ACTIVATE", "IA interna", null, null);""",
     """          mutateDB((d) => { const b = d.barbers.find((x) => x.id === isBarber.id); if (b) { b.active = true; b.updatedAt = new Date().toISOString(); } }); // sello
          audit("USER", isBarber.id, "ACTIVATE", "IA interna", null, null);"""),
    ("""          mutateDB((d) => { const b = d.barbers.find((x) => x.id === isBarber.id); if (b) b.active = false; });
          audit("USER", isBarber.id, "DEACTIVATE", "IA interna", null, { motivo: "eliminar con historial" });""",
     """          mutateDB((d) => { const b = d.barbers.find((x) => x.id === isBarber.id); if (b) { b.active = false; b.updatedAt = new Date().toISOString(); } }); // sello
          audit("USER", isBarber.id, "DEACTIVATE", "IA interna", null, { motivo: "eliminar con historial" });"""),
    ("""        mutateDB((d) => {
          d.barbers = d.barbers.filter((x) => x.id !== isBarber.id);
          delete d.availability[isBarber.id];
          for (const k of Object.keys(d.barberServices)) if (k.startsWith(`${isBarber.id}:`)) delete d.barberServices[k];
        });""",
     """        const deadB = new Date().toISOString();
        mutateDB((d) => {
          // tombstone: el barbero eliminado NO resucita al sincronizar
          const x = d.barbers.find((b) => b.id === isBarber.id);
          if (x) { x.removedAt = deadB; x.updatedAt = deadB; x.active = false; }
          delete d.availability[isBarber.id];
          for (const k of Object.keys(d.barberServices)) if (k.startsWith(`${isBarber.id}:`)) delete d.barberServices[k];
        });"""),
])

print("patches de motor aplicados")
