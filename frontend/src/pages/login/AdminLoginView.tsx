import { LanguageSelect, useI18n } from "@/i18n/I18nProvider";
import { LoginFormFields } from "./LoginFormFields";

type Props = { onBack?: () => void };

/** Login Admin — style WHM : fond sombre, carte centrée, peu de texte. */
export function AdminLoginView({ onBack }: Props) {
  const { t } = useI18n();
  return (
    <div className="vz-login-bg-admin flex min-h-screen flex-col items-center justify-center px-4 py-12">
      <div className="mb-6 flex items-center gap-3">
        <img src="/vzone-mark.svg" alt="" className="h-10 w-10 rounded-lg" width={40} height={40} />
        <span className="text-2xl font-semibold tracking-tight text-white">
          Vzone Panel <span className="font-normal text-[#8eb8e0]">WHM</span>
        </span>
      </div>

      <main className="w-full max-w-[360px] rounded border border-[#3d4f63] bg-[#f0f2f5] p-6 shadow-lg">
        <p className="mb-4 text-center text-xs font-medium uppercase tracking-wider text-slate-500">
          Vzone Panel Admin
        </p>
        <div className="mb-4 flex justify-end">
          <LanguageSelect />
        </div>
        <LoginFormFields variant="admin" />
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

      <p className="mt-8 text-xs text-slate-500">Copyright © {new Date().getFullYear()} Vzone Panel</p>
    </div>
  );
}
