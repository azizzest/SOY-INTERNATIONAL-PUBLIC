import type { AccountLocale, RegistrationIssue } from "./model";
import type { LocaleBundle as CoreLocaleBundle } from "../../platform/locale";
import { registerLocaleNamespace } from "../../platform/locale";

export interface AccountMessages {
  account: string; primaryNavigation: string; profile: string; security: string; achievements: string;
  preferences: string; support: string; about: string; legal: string; signOut: string; save: string;
  email: string; nickname: string; password: string; currentPassword: string; newPassword: string;
  recovery: string; register: string; login: string; age: string; terms: string; privacy: string;
  confirmDelete: string; confirmEmail: string; confirmPassword: string; passwordMismatch: string; deleteAccount: string; deleteWarning: string; theme: string; language: string;
  systemTheme: string; lightTheme: string; darkTheme: string; streak: string; longestStreak: string;
  loadingProfile: string; loadingStreak: string;
  registrationDeliveryFailed: string; registrationRefresh: string; registrationNetwork: string;
  requestFailed: string; rateLimited: string; saved: string; loginSuccess: string; profileSaved: string;
  accountDeleted: string; recoverySent: string; passwordReset: string; verificationSent: string;
  streakUnavailable: string; achievementsUnavailable: string;
  signOutSuccess: string; emailGateClosed: string; integrationUnavailable: string; legalMissing: string;
  supportUnavailable: string; aboutBody: string; termsTitle: string; privacyTitle: string;
  authEyebrow: Record<"login" | "register" | "recovery" | "reset", string>;
  authHeadline: Record<"login" | "register" | "recovery" | "reset", string>;
  authDescription: Record<"login" | "register" | "recovery" | "reset", string>;
  registrationIssues: Record<RegistrationIssue, string>;
}

/** Bundle shape matches CORE's pending nested LocaleBundle namespace API. */
export type LocaleBundle = CoreLocaleBundle;

export const ACCOUNT_MESSAGES = {
  en: {
    account: "Account", primaryNavigation: "Account navigation", profile: "Profile", security: "Security",
    achievements: "Achievements", preferences: "Settings", support: "Support", about: "About SOY INTERNATIONAL",
    legal: "Legal information", signOut: "Sign out", save: "Save changes", email: "Email", nickname: "Nickname",
    password: "Password", currentPassword: "Current password", newPassword: "New password", recovery: "Password recovery",
    register: "Create account", login: "Log in", age: "I am 18 or older", terms: "I accept the Terms of Service",
    privacy: "I acknowledge the Privacy Policy", confirmDelete: "Type DELETE to confirm", confirmEmail: "Confirm your email address", confirmPassword: "Confirm new password", passwordMismatch: "Passwords do not match.", deleteAccount: "Delete account",
    deleteWarning: "Deleting your account is permanent. Re-enter your password and confirm below.", theme: "Theme",
    language: "Language", systemTheme: "System", lightTheme: "Light", darkTheme: "Dark", streak: "Learning streak",
    longestStreak: "Longest streak", loadingProfile: "Loading profile…",
loadingStreak: "Loading streak…",
    registrationDeliveryFailed: "Verification email could not be sent. Please try again later.", registrationRefresh: "The legal documents changed. Reload this page before registering.", registrationNetwork: "Could not reach the registration service. Check your connection and try again.",
    requestFailed: "We could not complete that request. Check your details and try again.",
    rateLimited: "Please wait before trying again.", saved: "Saved.", loginSuccess: "You are signed in.",
    profileSaved: "Profile updated.", accountDeleted: "Account deleted.",
    recoverySent: "If the account can be recovered, instructions will be sent.", passwordReset: "Your password has been reset. Sign in with the new password.",
    verificationSent: "If registration succeeds, check your email for verification instructions.",
    streakUnavailable: "The verified streak service is not connected yet.", achievementsUnavailable: "Achievements are not provided by the verified account API yet.",
    signOutSuccess: "You have signed out.", emailGateClosed: "Email verification is temporarily unavailable. Please try again later.",
    integrationUnavailable: "This action is not available yet.", legalMissing: "Registration is temporarily unavailable. Please try again later.",
    supportUnavailable: "Support contact is not configured yet.", aboutBody: "SOY INTERNATIONAL supports Chinese language learning.",
    termsTitle: "Terms of Service", privacyTitle: "Privacy Policy",
    authEyebrow: { login: "SIGN IN", register: "CREATE YOUR ACCOUNT", recovery: "ACCOUNT RECOVERY", reset: "NEW PASSWORD" },
    authHeadline: { login: "Log in", register: "Register", recovery: "Account recovery", reset: "Reset password" },
    authDescription: {
      login: "Return to your saved lessons and continue the practice you started.",
      register: "Set up a learning record so your lessons and review can resume where you leave them.",
      recovery: "Use the email address linked to your account. Email recovery is disabled in this environment.",
      reset: "Set a new password for the account linked to this one-time reset link.",
    },
    registrationIssues: {
      email_required: "Enter your email address.", email_invalid: "Enter a valid email address.", display_name_too_long: "Use a nickname of at most 120 characters.", password_too_short: "Use a password with at least 12 characters.",
      age_required: "Confirm that you are 18 or older.", terms_required: "Accept the Terms of Service to continue.",
      privacy_required: "Acknowledge the Privacy Policy to continue.", legal_version_missing: "Approved terms and privacy versions are unavailable.",
    },
  },
  ru: {
    account: "Учетная запись", primaryNavigation: "Навигация по учетной записи", profile: "Профиль", security: "Безопасность",
    achievements: "Достижения", preferences: "Настройки", support: "Поддержка", about: "О SOY INTERNATIONAL",
    legal: "Правовая информация", signOut: "Выйти", save: "Сохранить изменения", email: "Электронная почта", nickname: "Имя",
    password: "Пароль", currentPassword: "Текущий пароль", newPassword: "Новый пароль", recovery: "Восстановление пароля",
    register: "Создать аккаунт", login: "Войти", age: "Мне исполнилось 18 лет", terms: "Принимаю условия использования",
    privacy: "Подтверждаю, что ознакомился(лась) с политикой конфиденциальности", confirmDelete: "Введите DELETE для подтверждения",
    confirmEmail: "Подтвердите адрес электронной почты", confirmPassword: "Повторите новый пароль", passwordMismatch: "Пароли не совпадают.", deleteAccount: "Удалить аккаунт", deleteWarning: "Удаление аккаунта необратимо. Повторно введите пароль и подтвердите действие ниже.",
    theme: "Тема", language: "Язык", systemTheme: "Системная", lightTheme: "Светлая", darkTheme: "Тёмная",
    streak: "Серия занятий", longestStreak: "Самая длинная серия", loadingProfile: "Загружаем профиль…",
loadingStreak: "Загружаем серию занятий…",
    registrationDeliveryFailed: "Не удалось отправить письмо подтверждения. Попробуйте позже.", registrationRefresh: "Правовые документы изменились. Обновите страницу перед регистрацией.", registrationNetwork: "Нет связи с сервисом регистрации. Проверьте подключение и попробуйте снова.",
    requestFailed: "Не удалось выполнить запрос. Проверьте данные и попробуйте ещё раз.",
    rateLimited: "Подождите немного и попробуйте снова.", saved: "Сохранено.", loginSuccess: "Вы вошли в аккаунт.",
    profileSaved: "Профиль обновлён.", accountDeleted: "Аккаунт удалён.",
    recoverySent: "Если аккаунт можно восстановить, мы отправим инструкции.", passwordReset: "Пароль изменён. Войдите с новым паролем.",
    verificationSent: "Если регистрация прошла успешно, проверьте почту для подтверждения адреса.",
    streakUnavailable: "Подтверждённая служба серий занятий пока не подключена.", achievementsUnavailable: "В проверенном API аккаунта пока нет достижений.",
    signOutSuccess: "Вы вышли из аккаунта.", emailGateClosed: "Подтверждение по электронной почте временно недоступно. Попробуйте позже.",
    integrationUnavailable: "Это действие пока недоступно.", legalMissing: "Регистрация временно недоступна. Пожалуйста, попробуйте позже.",
    supportUnavailable: "Канал поддержки пока не настроен.", aboutBody: "SOY INTERNATIONAL помогает изучать китайский язык.",
    termsTitle: "Условия использования", privacyTitle: "Политика конфиденциальности",
    authEyebrow: { login: "ВХОД", register: "СОЗДАНИЕ АККАУНТА", recovery: "ВОССТАНОВЛЕНИЕ ДОСТУПА", reset: "НОВЫЙ ПАРОЛЬ" },
    authHeadline: { login: "Вход", register: "Регистрация", recovery: "Восстановление аккаунта", reset: "Сброс пароля" },
    authDescription: {
      login: "Вернитесь к сохранённым урокам и продолжайте начатую практику.",
      register: "Создайте учебную запись, чтобы продолжать уроки и повторение с того места, где остановились.",
      recovery: "Укажите адрес электронной почты, связанный с аккаунтом. Отправка писем отключена в этой среде.",
      reset: "Задайте новый пароль для аккаунта по одноразовой ссылке сброса.",
    },
    registrationIssues: {
      email_required: "Введите адрес электронной почты.", email_invalid: "Введите действительный адрес электронной почты.", display_name_too_long: "Имя не должно превышать 120 символов.", password_too_short: "Пароль должен содержать не менее 12 символов.",
      age_required: "Подтвердите, что вам исполнилось 18 лет.", terms_required: "Для продолжения примите условия использования.",
      privacy_required: "Для продолжения подтвердите ознакомление с политикой конфиденциальности.", legal_version_missing: "Утверждённые версии документов недоступны.",
    },
  },
  tg: {
    account: "Ҳисоб", primaryNavigation: "Паймоиши ҳисоб", profile: "Профил", security: "Амният",
    achievements: "Дастовардҳо", preferences: "Танзимот", support: "Дастгирӣ", about: "Дар бораи SOY INTERNATIONAL",
    legal: "Маълумоти ҳуқуқӣ", signOut: "Баромадан", save: "Захира кардани тағйирот", email: "Почтаи электронӣ", nickname: "Ном",
    password: "Рамз", currentPassword: "Рамзи ҷорӣ", newPassword: "Рамзи нав", recovery: "Барқарор кардани рамз",
    register: "Эҷоди ҳисоб", login: "Даромадан", age: "Ман 18-сола ё калонтарам", terms: "Шартҳои истифодаро қабул мекунам",
    privacy: "Сиёсати махфиятро хондаам", confirmDelete: "Барои тасдиқ DELETE нависед", confirmEmail: "Суроғаи почтаи электрониро тасдиқ кунед", confirmPassword: "Рамзи навро такрор кунед", passwordMismatch: "Рамзҳо мувофиқат намекунанд.", deleteAccount: "Нест кардани ҳисоб",
    deleteWarning: "Нест кардани ҳисоб бозгаштнопазир аст. Рамзро дубора ворид карда, амалро дар поён тасдиқ кунед.",
    theme: "Мавзӯъ", language: "Забон", systemTheme: "Мувофиқи дастгоҳ", lightTheme: "Равшан", darkTheme: "Торик",
    streak: "Силсилаи омӯзиш", longestStreak: "Дарозтарин силсила", loadingProfile: "Профил бор мешавад…",
loadingStreak: "Силсила бор мешавад…",
    registrationDeliveryFailed: "Фиристодани номаи тасдиқ имкон надошт. Баъдтар кӯшиш кунед.", registrationRefresh: "Ҳуҷҷатҳои ҳуқуқӣ тағйир ёфтанд. Саҳифаро нав кунед.", registrationNetwork: "Ба хадамоти сабти ном пайваст нашудем. Пайвастро санҷед.",
    requestFailed: "Дархост иҷро нашуд. Маълумотро санҷида, дубора кӯшиш кунед.",
    rateLimited: "Каме интизор шуда, дубора кӯшиш кунед.", saved: "Захира шуд.", loginSuccess: "Шумо ворид шудед.",
    profileSaved: "Профил нав шуд.", accountDeleted: "Ҳисоб нест карда шуд.",
    recoverySent: "Агар ҳисобро барқарор кардан имкон дошта бошад, дастурҳо фиристода мешаванд.", passwordReset: "Рамз иваз шуд. Бо рамзи нав ворид шавед.",
    verificationSent: "Агар сабти ном муваффақ бошад, барои тасдиқи почтаи электронӣ паёмро санҷед.",
    streakUnavailable: "Хадамоти тасдиқшудаи силсилаҳо ҳоло пайваст нест.", achievementsUnavailable: "Дар API-и тасдиқшудаи ҳисоб ҳоло дастовардҳо нестанд.",
    signOutSuccess: "Шумо баромадед.", emailGateClosed: "Тасдиқи почтаи электронӣ муваққатан дастрас нест. Лутфан баъдтар кӯшиш кунед.",
    integrationUnavailable: "Ин амал ҳоло дастрас нест.", legalMissing: "Бақайдгирӣ муваққатан дастрас нест. Лутфан баъдтар кӯшиш кунед.",
    supportUnavailable: "Роҳи дастгирӣ ҳоло танзим нашудааст.", aboutBody: "SOY INTERNATIONAL барои омӯзиши забони чинӣ кӯмак мекунад.",
    termsTitle: "Шартҳои истифода", privacyTitle: "Сиёсати махфият",
    authEyebrow: { login: "ВОРИДШАВӢ", register: "СОХТАНИ ҲИСОБ", recovery: "БАРҚАРОРСОЗИИ ДАСТРАСӢ", reset: "РАМЗИ НАВ" },
    authHeadline: { login: "Воридшавӣ", register: "Бақайдгирӣ", recovery: "Барқарорсозии ҳисоб", reset: "Аз нав гузоштани рамз" },
    authDescription: {
      login: "Ба дарсҳои захирашуда баргардед ва машқи оғозкардаатонро идома диҳед.",
      register: "Ҳисоби омӯзишӣ созед, то дарсҳо ва такрорро аз ҷое, ки монда будед, идома диҳед.",
      recovery: "Суроғаи почтаи ба ҳисоб пайвастшударо ворид кунед. Фиристодани почта дар ин муҳит ғайрифаъол аст.",
      reset: "Барои ҳисоби бо ин пайванди якдафъаина пайвастшуда рамзи нав гузоред.",
    },
    registrationIssues: {
      email_required: "Суроғаи почтаи электрониро ворид кунед.", email_invalid: "Суроғаи дурусти почтаи электрониро ворид кунед.", display_name_too_long: "Ном бояд то 120 аломат бошад.", password_too_short: "Рамз бояд ҳадди ақал 12 аломат дошта бошад.",
      age_required: "Тасдиқ кунед, ки шумо 18-сола ё калонтар ҳастед.", terms_required: "Барои идома шартҳои истифодаро қабул кунед.",
      privacy_required: "Барои идома тасдиқ кунед, ки сиёсати махфиятро хондаед.", legal_version_missing: "Нусхаҳои тасдиқшудаи ҳуҷҷатҳо дастрас нестанд.",
    },
  },
} satisfies Record<AccountLocale, AccountMessages> & LocaleBundle;

export const ACCOUNT_TRANSLATIONS: CoreLocaleBundle = ACCOUNT_MESSAGES;
registerLocaleNamespace("account", ACCOUNT_TRANSLATIONS);

export const ACCOUNT_MESSAGE_KEYS = Object.keys(ACCOUNT_MESSAGES.en) as (keyof AccountMessages)[];
