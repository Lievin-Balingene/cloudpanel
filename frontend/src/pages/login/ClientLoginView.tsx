import { LanguageSelect, useI18n } from "@/i18n/I18nProvider";
import { LoginFormFields } from "./LoginFormFields";

type Props = { onBack?: () => void };

/** Login Client — style cPanel : fond gris, carte blanche, accent orange. */
export function ClientLoginView({ onBack }: Props) {
  const { t } = useI18n();
  return (
    <div className="vz-login-bg-client flex min-h-screen flex-col items-center justify-center px-4 py-12">
      <div className="mb-6 flex items-center gap-2.5">
        <img src="/vzone-mark.svg" alt="" className="h-11 w-11 rounded-lg" width={44} height={44} />
        <span className="text-[1.75rem] font-semibold tracking-tight text-[#1a2f45]">
          Anga<span className="text-[#ff6c2c]">Panel</span>
        </span>
      </div>

      <main className="w-full max-w-[360px] rounded border border-slate-200 bg-white p-6 shadow-sm">
        <div className="mb-4 flex justify-end">
          <LanguageSelect />
        </div>
        <LoginFormFields variant="client" />
        {onBack && (
          <button
            type="button"
            onClick={onBack}
            className="mt-4 w-full text-center text-xs text-slate-500 hover:underline"
          >
            {t("Retour")}
          </button>
        )}
      </main>

      <p className="mt-8 text-xs text-slate-400">Copyright © {new Date().getFullYear()} Vzone Panel</p>
    </div>
  );
}
