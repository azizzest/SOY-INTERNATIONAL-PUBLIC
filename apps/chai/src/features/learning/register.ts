import { registerLocaleNamespace } from "../../platform/locale";
import { learningMessages } from "./messages";

/** Import once from the learning route before rendering localized copy. */
registerLocaleNamespace("learning", learningMessages);
