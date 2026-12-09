import { Server } from "lucide-react";
import { PageHeader } from "@/components/ui/PageChrome";

export function WhmKvmPage() {
  return (
    <div className="space-y-4 animate-fade-up">
      <PageHeader
        title="Virtualiser les KVM"
        subtitle="Créer des machines virtuelles depuis le panneau de contrôle du cloud."
      />
      <section className="vz-panel flex items-start gap-3 p-4 sm:p-5">
        <Server className="mt-0.5 h-5 w-5 shrink-0 text-cp-orange" />
        <div className="space-y-2">
          <p className="text-sm font-semibold text-cp-text">
            Nous sommes sur un VPS. Impossible d’utiliser cette fonctionnalité.
          </p>
          <p className="text-sm leading-relaxed text-cp-muted">
            KVM lance des machines virtuelles sur un serveur dédié. Ce panneau tourne déjà dans un
            VPS : cette machine ne peut pas en virtualiser d’autres. Le bouton reste visible pour
            montrer la fonction du panneau de contrôle cloud.
          </p>
        </div>
      </section>
    </div>
  );
}
