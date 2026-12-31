import { setTranslations } from "../core/l10n";

setTranslations(JSON.parse(document.body.dataset.l10n || "{}"));
