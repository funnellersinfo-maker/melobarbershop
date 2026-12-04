"use client";
// ============================================================ COMPARTIR (solo dueño)
// Generador de QR para llevar clientes a la agenda: el QR general de reservas,
// el QR de la plataforma (registro en la app del cliente) y el QR de reseñas
// de cada barbero. Todos con el perrito de la marca al centro, descargables
// o mostrables a pantalla completa desde el celular.

import { QrShareCard } from "@/components/melo/QrShareCard";
import { bookingLink, reviewLink, platformAppLink } from "@/lib/qrcode";
import { getDB } from "@/lib/store";
import { Star, Users, Smartphone } from "lucide-react";

export function ShareView() {
  const db = getDB();
  const barbers = db.barbers.filter((b) => b.active);
  // conversiones: clientes registrados vía QR de cada barbero
  const conversions = db.clients.reduce<Record<string, number>>((acc, c) => {
    if (c.registeredByBarberId) acc[c.registeredByBarberId] = (acc[c.registeredByBarberId] ?? 0) + 1;
    return acc;
  }, {});

  return (
    <div className="space-y-6">
      <div>
        <h2 className="font-display text-2xl font-bold">Compartir y traer clientes</h2>
        <p className="mt-1 text-sm text-ink-soft">
          Muestra el QR en el mostrador, pégalo en el espejo o mándalo por WhatsApp. Cada código lleva al cliente directo a donde quieres: a reservar, a la app del cliente o a calificar a un barbero.
        </p>
      </div>

      {/* QR general de reservas + plataforma */}
      <div className="grid gap-4 md:grid-cols-2">
        <QrShareCard
          title="Reservas de la barbería"
          subtitle="Al escanearlo, el cliente ve la agenda para reservar su cita al instante."
          url={bookingLink()}
          filename="melo-qr-reservas"
        />
        <div className="space-y-4">
          <QrShareCard
            title="App del cliente (plataforma)"
            subtitle="Registro con celular: el cliente entra a tu CRM con historial, visitas y recompensas."
            url={platformAppLink()}
            filename="melo-qr-app"
          />
          <div className="rounded-3xl border border-brass/40 bg-brass/10 p-5 text-xs text-brass-dark">
            <Smartphone className="mb-2 h-5 w-5" />
            <div className="font-semibold">Proceso comercial</div>
            <ol className="mt-1.5 list-decimal space-y-1 pl-4 opacity-90">
              <li>En los últimos 5 minutos del corte, el barbero invita al cliente a valorarlo con su QR de reseñas.</li>
              <li>Después le presenta el QR de la plataforma (este de arriba).</li>
              <li>El cliente se registra con su celular e instala la app si su teléfono lo permite.</li>
              <li>Aprende a reservar y a ver sus beneficios.</li>
            </ol>
          </div>
        </div>
      </div>

      {/* QR por barbero: reseñas + registro con origen (conversiones) */}
      <div>
        <div className="mb-3 flex items-center gap-2">
          <Users className="h-5 w-5 text-brass-dark" />
          <h3 className="font-display text-lg font-bold">QR por barbero</h3>
        </div>
        <p className="mb-4 text-sm text-ink-soft">
          Reseñas personalizadas y registro con origen: el QR «app» de cada barbero marca quién lo registró, para medir conversiones por barbero.
        </p>
        {barbers.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-ink/15 px-6 py-8 text-center text-ink-soft">
            Aún no hay barberos activos. Crea uno en «Equipo» y aquí aparecerán sus QR.
          </div>
        ) : (
          <div className="space-y-6">
            {barbers.map((b) => {
              const reviews = db.comments.filter((c) => c.barberId === b.id && c.postId === null && !c.hidden && !c.removedAt && c.rating);
              const avg = reviews.length ? reviews.reduce((s, c) => s + (c.rating ?? 0), 0) / reviews.length : 0;
              return (
                <div key={b.id} className="rounded-3xl border border-ink/10 bg-ivory p-5 shadow-sm">
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <div className="font-display text-base font-bold">{b.name}</div>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-ink-soft">
                      <span className="inline-flex items-center gap-1">
                        <Star className="h-3.5 w-3.5 fill-brass text-brass" />
                        {reviews.length > 0 ? `${Math.round(avg * 10) / 10} / 5 · ${reviews.length} reseña${reviews.length === 1 ? "" : "s"}` : "Sin reseñas"}
                      </span>
                      <span className="rounded-full bg-brass/15 px-2 py-0.5 text-brass-dark">
                        {conversions[b.id] ?? 0} registro{(conversions[b.id] ?? 0) === 1 ? "" : "s"} por su QR
                      </span>
                    </div>
                  </div>
                  <div className="grid gap-4 md:grid-cols-2">
                    <QrShareCard
                      title={`Reseñas de ${b.name}`}
                      subtitle="Solo para calificarlo a él"
                      url={reviewLink(b.reviewCode)}
                      filename={`melo-qr-reseñas-${b.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`}
                    />
                    <QrShareCard
                      title={`Registro de ${b.name}`}
                      subtitle="App del cliente, con origen en su QR"
                      url={platformAppLink(b.id)}
                      filename={`melo-qr-app-${b.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
