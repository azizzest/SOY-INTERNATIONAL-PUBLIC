import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import type { Locale } from "../../../contracts/core";
import {
  LANGUAGE_PROGRAM_TYPES,
  MAJOR_PROGRAM_TYPES,
  PROGRAM_TYPES,
  addSearchTerm,
  createEmptyFilters,
  hasActiveFilters,
  removeFilter,
  setAnnualBudget,
  setProgramType,
  setSort,
  toggleFilterValue,
  toUniversityQueryV1,
  type CatalogFilters,
} from "./catalog-model.mjs";
import type { createUniversityApiV1 } from "./api";
import { academicProfileCandidate, buildAcademicProfile, type AcademicProfileEnvelopeV1, type AcademicProfileV1, type EligibilityResultV1, type PersonalizedMatchV1 } from "./academic-profile.mjs";
import type { UniversityApplicationV1, UniversityCatalogV1, UniversityRecordV1 } from "./schema.mjs";
import { compareRecordKey, MAX_COMPARE_PROGRAMS, toggleComparedRecord } from "./compare-state.mjs";
import { resolveApplicationDetails } from "./history-details.mjs";
import { isDistinctProgramLabel } from "./program-presentation.mjs";
import { formatApplicationTimestamp, presentApplicationStatus } from "./application-history.mjs";
import { universityMessages, universitySyntheticPreview } from "./messages";
import "./university-catalog.css";

export interface UniversityCatalogProps {
  readonly api: ReturnType<typeof createUniversityApiV1>;
  readonly locale: Locale;
  readonly synthetic?: boolean;
}

const localized = (value: Record<string, string>, locale: Locale) => value[locale === "tg" ? "tj" : locale] || value.en || value.ru || value.zh || value.tj || "";
const locationText = (record: UniversityRecordV1, locale: Locale) =>
  (["city", "province", "country"] as const).map(key => {
    const value = record.location_i18n?.[key];
    return value?.[locale === "tg" ? "tj" : locale] || record[key];
  }).filter(Boolean).join(", ");
const languageCodes: Record<string, string> = {Chinese:"zh", English:"en", Russian:"ru", Tajik:"tg"};
const languageLabel = (value: string, locale: Locale) => {
  const code = Object.hasOwn(languageCodes, value) ? languageCodes[value] : undefined;
  if (!code || locale === "en") return value;
  try { return new Intl.DisplayNames([locale === "tg" ? "tg-TJ" : locale], {type:"language", fallback:"none"}).of(code) || value; }
  catch { return value; }
};
const degreeLabel = (value: string, t: ReturnType<typeof universityMessages>) => {
  const keys = {Bachelor:"bachelor", Master:"master", PhD:"phd"} as const;
  const key = Object.hasOwn(keys, value) ? keys[value as keyof typeof keys] : undefined;
  return key ? t.programTypes[key] : value;
};
const periodLabel = (value: string, t: ReturnType<typeof universityMessages>) => {
  if (["year","annual","per_year","academic_year"].includes(value)) return t.annual;
  if (["semester","per_semester","term"].includes(value)) return t.semester;
  if (["month","monthly","per_month"].includes(value)) return t.month;
  return value;
};
const favoriteKey = (publicId: string, programRef: string | null | undefined) => `${publicId}\u0000${programRef ?? ""}`;
const formatCny = (amount: number, locale: Locale) => new Intl.NumberFormat(locale === "tg" ? "tg-TJ" : locale, { style: "currency", currency: "CNY", maximumFractionDigits: 0 }).format(amount);

function errorText(error: { status?: number; kind?: string }, t: ReturnType<typeof universityMessages>) {
  if (error.status === 409) return t.duplicate;
  if (error.status === 401 || error.status === 403 || error.kind === "unauthenticated") return t.login;
  return t.error;
}

function CheckboxGroup({
  label,
  values,
  selected,
  onToggle,
  emptyText,
  displayValue,
}: {
  label: string;
  values: readonly string[];
  selected: readonly string[];
  onToggle: (value: string) => void;
  emptyText: string;
  displayValue?: (value: string) => string;
}) {
  const hasValues = values.length > 0;
  return <fieldset className={`university-filter-group${hasValues ? "" : " university-filter-group-empty"}`}>
    <legend>{label}</legend>
    {hasValues ? <div className="university-check-list">
      {values.map((value) => <label className="university-check" key={value}>
        <input type="checkbox" checked={selected.includes(value)} onChange={() => onToggle(value)} />
        <span>{displayValue?.(value) || value}</span>
      </label>)}
    </div> : <p className="university-filter-empty">{emptyText}</p>}
  </fieldset>;
}

function formatRequirementStatus(status: string, t: ReturnType<typeof universityMessages>) {
  if (status === "specified") return t.required;
  if (status === "not_required") return t.notRequired;
  return t.unknownStatus;
}

const sourceLabels = {
  en: {informational:"Information only · applications not confirmed",confirmed:"Application information",sources:"University sources",facts:"Source summaries"},
  ru: {informational:"Информационная запись · приём не подтверждён",confirmed:"Информация о подаче",sources:"Источники университета",facts:"Сведения из источников"},
  tg: {informational:"Танҳо маълумот · қабул тасдиқ нашудааст",confirmed:"Маълумоти дархост",sources:"Манбаъҳои донишгоҳ",facts:"Маълумоти манбаъ"}
};

function ProgramDetails({ record, locale, t }: { record: UniversityRecordV1; locale: Locale; t: ReturnType<typeof universityMessages> }) {
  const program = record.program;
  const sourceText = sourceLabels[locale];
  const feeLabel = (kind: string) => t.feeTypes[kind as keyof typeof t.feeTypes] ?? kind;
  const costClassLabel = (kind: string) => t.costClasses[kind as keyof typeof t.costClasses] ?? kind;
  const statusText = (status: string) => status === "open" ? t.open : status === "upcoming" ? t.upcoming : status === "closed" ? t.closed : t.unconfirmed;
  return <>
    {!!record.source_facts?.length && <><h4>{sourceText.facts}</h4><ul>{record.source_facts.map(f=><li key={f.field} lang={f.text_i18n?.[locale === "tg" ? "tj" : locale] ? locale : "en"}>{f.text_i18n ? localized(f.text_i18n, locale) || f.text : f.text}</li>)}</ul></>}
    {!!record.source_urls?.length && <><h4>{sourceText.sources}</h4><ul>{record.source_urls.map((url,i)=><li key={url}><a href={url} target="_blank" rel="noreferrer">{sourceText.sources} {i+1}</a></li>)}</ul></>}
    {record.listing_kind==="confirmed_application" && record.application_url && <a href={record.application_url} target="_blank" rel="noreferrer">{sourceText.confirmed}</a>}
    <h4>{t.fees}</h4>
    {program.fees.length === 0 ? <p>{t.noCost}</p> : <ul>{program.fees.map((fee, index) => <li key={`${fee.fee_type}-${index}`}>
      <strong>{feeLabel(fee.fee_type)}</strong>: {fee.presence_status === "specified" && fee.amount !== null && fee.currency === "CNY" ? `${formatCny(fee.amount, locale)}${fee.fee_period ? ` / ${periodLabel(fee.fee_period, t)}` : ""}` : t.unknown}
      {fee.cost_class && <span> · {costClassLabel(fee.cost_class)}</span>}
      {fee.conditions.length > 0 && <span> — {fee.conditions.join("; ")}</span>}
    </li>)}</ul>}
    <h4>{t.requirements}</h4>
    {program.requirements.length === 0 ? <p>{t.requirementsUnknown}</p> : <ul>{program.requirements.map((requirement, index) => <li key={`${requirement.requirement_type}-${index}`}>
      <strong>{t.requirementTypes[requirement.requirement_type as keyof typeof t.requirementTypes] ?? requirement.requirement_type}</strong>: {formatRequirementStatus(requirement.presence_status, t)}
      {Object.entries(requirement.details).length > 0 && <span> — {Object.entries(requirement.details).map(([key, value]) => `${key.replaceAll("_", " ")}: ${Array.isArray(value) ? value.join(", ") : String(value)}`).join("; ")}</span>}
    </li>)}</ul>}
    <h4>{t.deadlines}</h4>
    {program.intakes.length === 0 ? <p>{t.unknown}</p> : <ul>{program.intakes.map((intake, index) => <li key={`${intake.intake_label}-${index}`}>
      {intake.intake_label || intake.intake_start || t.unknown}: {statusText(intake.availability_status)}
      {intake.application_deadline && <span> · {intake.application_deadline}</span>}
    </li>)}</ul>}
    {program.languages.length > 0 && <p><strong>{t.language}:</strong> {program.languages.map(value => languageLabel(value, locale)).join(", ")}</p>}
  </>;
}


function latestExam(profile: AcademicProfileV1 | null, type: keyof AcademicProfileV1["exams"]) {
  return [...(profile?.exams[type] ?? [])].sort((a, b) => b.taken_at.localeCompare(a.taken_at))[0];
}

function AcademicProfileFields({ profile, t }: { profile: AcademicProfileV1 | null; t: ReturnType<typeof universityMessages> }) {
  const tests = ["hsk", "ielts", "toefl", "duolingo", "csca"] as const;
  return <div className="university-academic-fields">
    <fieldset className="university-profile-group"><legend>{t.education}</legend>
      <label>{t.highestCompleted}<input name="highest_completed" maxLength={100} defaultValue={profile?.education.highest_completed ?? ""} /></label>
    </fieldset>
    <fieldset className="university-profile-group"><legend>{t.gpa}</legend><div className="university-profile-grid">
      <label>{t.gpaScore}<input name="gpa_score" type="number" min="0" max="1000" step="any" defaultValue={profile?.gpa?.score ?? ""} /></label>
      <label>{t.gpaScaleId}<input name="gpa_scale_id" maxLength={80} defaultValue={profile?.gpa?.scale_id ?? ""} /></label>
      <label>{t.gpaScaleLabel}<input name="gpa_scale_label" maxLength={100} defaultValue={profile?.gpa?.label ?? ""} /></label>
      <label>{t.gpaScaleMin}<input name="gpa_scale_min" type="number" min="0" max="1000" step="any" defaultValue={profile?.gpa?.min ?? ""} /></label>
      <label>{t.gpaScaleMax}<input name="gpa_scale_max" type="number" min="0" max="1000" step="any" defaultValue={profile?.gpa?.max ?? ""} /></label>
    </div></fieldset>
    <fieldset className="university-profile-group"><legend>{t.exams}</legend>
      <div className="university-academic-exams">{tests.map((type) => {
        const attempt = latestExam(profile, type);
        return <fieldset className="university-profile-test" key={type}><legend>{t[type]}</legend><div className="university-profile-grid">
          {type === "hsk" && <label>{t.hskLevel}<input name="hsk_level" type="number" min="1" max="9" step="any" defaultValue={attempt?.level ?? ""} /></label>}
          <label>{t.testScore}<input name={`${type}_score`} type="number" min="0" max={type === "hsk" ? 3000 : 1000} step="any" defaultValue={attempt?.score ?? ""} /></label>
          <label>{t.testVersion}<input name={`${type}_test_version`} maxLength={80} defaultValue={attempt?.test_version ?? ""} /></label>
          <label>{t.testDate}<input name={`${type}_taken_at`} type="date" defaultValue={attempt?.taken_at ?? ""} /></label>
          {type === "csca" && <label>{t.cscaSubjects}<input name="csca_subjects" maxLength={1000} defaultValue={attempt?.subjects?.join(", ") ?? ""} /></label>}
        </div></fieldset>;
      })}</div>
    </fieldset>
    <fieldset className="university-profile-group"><legend>{t.profileBudget}</legend><div className="university-profile-grid">
      <label>{t.budgetAmount}<input name="budget_amount" type="number" min="0" max="1000000000" step="any" defaultValue={profile?.budget?.amount ?? ""} /></label>
      <label>{t.budgetCurrency}<input name="budget_currency" maxLength={3} pattern="[A-Za-z]{3}" defaultValue={profile?.budget?.currency ?? ""} /></label>
      <label>{t.budgetPeriod}<input name="budget_fee_period" maxLength={80} defaultValue={profile?.budget?.fee_period ?? ""} /></label>
    </div></fieldset>
    <fieldset className="university-profile-group"><legend>{t.preferences}</legend><div className="university-profile-grid">
      <label>{t.preferredFields}<input name="preferred_fields" maxLength={1000} defaultValue={profile?.preferences.fields.join(", ") ?? ""} /></label>
      <label>{t.preferredMajors}<input name="preferred_majors" maxLength={1000} defaultValue={profile?.preferences.majors.join(", ") ?? ""} /></label>
    </div></fieldset>
  </div>;
}

function eligibilityStatusLabel(status: string, t: ReturnType<typeof universityMessages>) {
  if (status === "eligible") return t.eligibilityEligible;
  if (status === "ineligible") return t.eligibilityIneligible;
  return t.eligibilityUnknown;
}

function EligibilityChecks({ checks, t }: { checks: readonly { requirement_type: string; status: string }[]; t: ReturnType<typeof universityMessages> }) {
  return <ul className="university-eligibility-checks">{checks.map((check, index) => <li key={`${check.requirement_type}-${index}`}>
    <span>{t.requirementTypes[check.requirement_type as keyof typeof t.requirementTypes] ?? check.requirement_type}</span>
    <strong>{check.status === "pass" ? t.eligibilityPass : check.status === "fail" ? t.eligibilityFail : t.eligibilityCheckUnknown}</strong>
  </li>)}</ul>;
}

function EligibilityGuidance({ result, t }: { result: EligibilityResultV1 | PersonalizedMatchV1; t: ReturnType<typeof universityMessages> }) {
  return <section className="university-eligibility-result" aria-live="polite">
    <h4>{t.eligibilityResult}</h4><p>{eligibilityStatusLabel(result.status, t)}</p>
    {"budget_status" in result && <dl className="university-match-signals">
      <div><dt>{t.budget}</dt><dd>{result.budget_status === "within_budget" ? t.budgetWithin : result.budget_status === "not_provided" ? t.budgetNotProvided : result.budget_status === "incomparable" ? t.budgetIncomparable : result.budget_status === "over_budget" ? t.budgetOver : t.budgetUnknown}</dd></div>
      <div><dt>{t.preferences}</dt><dd>{result.preference_status === "matched" ? t.preferenceMatched : result.preference_status === "not_matched" ? t.preferenceNotMatched : result.preference_status === "not_requested" ? t.preferenceNotRequested : t.preferenceUnknown}</dd></div>
    </dl>}
    <EligibilityChecks checks={result.checks} t={t} />
    <p className="university-eligibility-disclaimer">{t.eligibilityDisclaimer}</p>
  </section>;
}

function ProgramCard({ record, locale, t, saved, favoriteBusy, favoriteDisabled, compareSelected, compareDisabled, eligibilityBusy, eligibilityError, eligibilityResult, onFavorite, onCompare, onAsk, onEligibility }: {
  record: UniversityRecordV1; locale: Locale; t: ReturnType<typeof universityMessages>; saved: boolean; favoriteBusy: boolean; favoriteDisabled: boolean;
  compareSelected: boolean; compareDisabled: boolean; eligibilityBusy: boolean; eligibilityError: boolean; eligibilityResult: EligibilityResultV1 | undefined;
  onFavorite: () => void; onCompare: () => void; onAsk: () => void; onEligibility: () => void;
}) {
  const program = record.program;
  const serverActionsAvailable = Boolean(program.program_ref);
  const programTypeLabel = program.catalog_type ? t.programTypes[program.catalog_type as keyof typeof t.programTypes] ?? program.catalog_type : "";
  const degreeLevel = degreeLabel(program.degree_level.trim(), t);
  const showDegreeLevel = isDistinctProgramLabel(programTypeLabel, degreeLevel);
  const tuition = program.fees.find((fee) => fee.fee_type === "tuition");
  const annual = tuition?.presence_status === "specified" && tuition.currency === "CNY" ? tuition.annual_tuition_cny : null;
  const shownTuition = tuition?.presence_status === "specified" && tuition.amount !== null && tuition.currency === "CNY"
    ? `${formatCny(tuition.amount, locale)}${tuition.fee_period ? ` / ${periodLabel(tuition.fee_period, t)}` : ""}`
    : t.tuitionUnknown;
  const intakeSummary = program.intakes.map((intake) => [intake.intake_label || intake.intake_start, intake.application_deadline].filter(Boolean).join(" · ")).filter(Boolean).join("; ") || t.unknown;
  const years = (min: number, max: number) => min === max ? `${min} ${t.years}` : `${min}–${max} ${t.years}`;
  return <article className="university-program">
    <div className="university-program-heading">
      <div><p className="university-program-location">{locationText(record, locale)}</p><h3>{localized(record.university_name, locale) || t.unknown}</h3><p className="university-program-name">{localized(program.name, locale) || t.unknown}</p></div>
      {serverActionsAvailable && <button type="button" className="university-save" aria-pressed={saved} aria-busy={favoriteBusy} aria-label={favoriteBusy ? t.favoriteSaving : saved ? t.unfavorite : t.favorite} disabled={favoriteBusy || favoriteDisabled} onClick={onFavorite}><span aria-hidden="true">{favoriteBusy ? "…" : saved ? "♥" : "♡"}</span></button>}
    </div>
    <div className="university-program-actions-primary">{serverActionsAvailable && <button type="button" className="university-ask-link" aria-label={t.request} title={t.request} onClick={onAsk}><span className="university-action-full">{t.request}</span><span className="university-action-compact">{t.request.trim().split(/\s+/)[0]}</span></button>}<button type="button" className="university-compare-toggle" aria-pressed={compareSelected} aria-label={compareSelected ? t.removeCompare : t.compare} title={compareSelected ? t.removeCompare : t.compare} disabled={compareDisabled && !compareSelected} onClick={onCompare}><span className="university-action-full">{compareSelected ? t.removeCompare : t.compare}</span><span className="university-action-compact">{compareSelected ? t.removeCompare.trim().split(/\s+/)[0] : t.compare}</span></button>{serverActionsAvailable && <button type="button" className="university-eligibility-action" aria-label={t.eligibilityButton} title={t.eligibilityButton} disabled={eligibilityBusy} aria-busy={eligibilityBusy} onClick={onEligibility}><span className="university-action-full">{eligibilityBusy ? t.eligibilityChecking : t.eligibilityButton}</span><span className="university-action-compact">{eligibilityBusy ? t.eligibilityChecking.trim().split(/\s+/)[0] : t.eligibilityButton.trim().split(/\s+/)[0]}</span></button>}</div>
    {record.listing_kind && <p>{record.listing_kind === "informational" ? sourceLabels[locale].informational : sourceLabels[locale].confirmed}</p>}
    <ul className="university-program-meta">{programTypeLabel && <li>{programTypeLabel}</li>}{showDegreeLevel && <li>{degreeLevel}</li>}{program.duration && <li>{years(program.duration.min_years, program.duration.max_years)}</li>}</ul>
    {program.majors.length > 0 && <p className="university-program-majors">{program.majors.join(" · ")}</p>}
    <div className="university-tuition"><span>{t.annualTuition}</span><strong>{annual !== null ? `${formatCny(annual, locale)} / ${t.annual}` : shownTuition}</strong></div>
    <p className="university-offer-intake"><span>{t.intake}:</span> {intakeSummary}</p>
    {record.personalized_match && <EligibilityGuidance result={record.personalized_match} t={t} />}
    {eligibilityError && <p className="university-eligibility-error" role="alert">{t.eligibilityError}</p>}
    {eligibilityResult && <EligibilityGuidance result={eligibilityResult} t={t} />}
    <details className="university-details"><summary>{t.details}</summary><section><ProgramDetails record={record} locale={locale} t={t} /></section></details>
  </article>;
}

export function UniversityCatalog({ api, locale, synthetic = false }: UniversityCatalogProps) {
  const t = universityMessages(locale);
  const [filters, setFilters] = useState<CatalogFilters>(createEmptyFilters);
  const [universityTermInput, setUniversityTermInput] = useState("");
  const [programTermInput, setProgramTermInput] = useState("");
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);
  const mobileFilterDialogRef = useRef<HTMLDialogElement>(null);
  const mobileFilterTriggerRef = useRef<HTMLButtonElement>(null);
  const [message, setMessage] = useState("");
  const [inquiryMessage, setInquiryMessage] = useState("");
  const [selectedProgram, setSelectedProgram] = useState("");
  const [catalog, setCatalog] = useState<UniversityCatalogV1 | null>(null);
  const [applications, setApplications] = useState<readonly UniversityApplicationV1[]>([]);
  const [favorites, setFavorites] = useState<ReadonlySet<string>>(new Set());
  const [comparison, setComparison] = useState<readonly UniversityRecordV1[]>([]);
  const [favoritesLoaded, setFavoritesLoaded] = useState(false);
  const [favoritesError, setFavoritesError] = useState(false);
  const [applicationsLoaded, setApplicationsLoaded] = useState(false);
  const [applicationsError, setApplicationsError] = useState(false);
  const [academicProfile, setAcademicProfile] = useState<AcademicProfileEnvelopeV1 | null>(null);
  const [profileLoaded, setProfileLoaded] = useState(false);
  const [profileError, setProfileError] = useState(false);
  const [profileBusy, setProfileBusy] = useState(false);
  const [profileMessage, setProfileMessage] = useState("");
  const [catalogReload, setCatalogReload] = useState(0);
  const [eligibilityBusy, setEligibilityBusy] = useState<ReadonlySet<string>>(new Set());
  const [eligibilityErrors, setEligibilityErrors] = useState<ReadonlySet<string>>(new Set());
  const [eligibilityResults, setEligibilityResults] = useState<ReadonlyMap<string, EligibilityResultV1>>(new Map());
  const [favoriteBusy, setFavoriteBusy] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const queryKey = JSON.stringify(toUniversityQueryV1(filters));
  const page = filters.cursor / filters.limit + 1;

  const loadFavorites = useCallback((signal?: AbortSignal) => {
    setFavoritesLoaded(false);
    setFavoritesError(false);
    api.listFavorites(signal).then((result) => {
      if (signal?.aborted) return;
      setFavoritesLoaded(true);
      if (result.ok) {
        setFavorites(new Set(result.value.map((item) => favoriteKey(item.public_id, item.program_ref))));
        setFavoritesError(false);
      } else {
        setFavoritesError(true);
        if (result.error.status === 401 || result.error.status === 403) setMessage(t.login);
      }
    }).catch(() => { if (!signal?.aborted) { setFavoritesLoaded(true); setFavoritesError(true); } });
  }, [api, t]);
  const loadApplications = useCallback((signal?: AbortSignal) => {
    setApplicationsLoaded(false);
    setApplicationsError(false);
    api.listApplications(signal).then((result) => {
      if (signal?.aborted) return;
      setApplicationsLoaded(true);
      if (result.ok) {
        setApplications(result.value);
        setApplicationsError(false);
      } else {
        setApplicationsError(true);
        if (result.error.status === 401 || result.error.status === 403) setMessage(t.login);
      }
    }).catch(() => { if (!signal?.aborted) { setApplicationsLoaded(true); setApplicationsError(true); } });
  }, [api, t]);
  const loadAcademicProfile = useCallback((signal?: AbortSignal) => {
    setProfileLoaded(false);
    setProfileError(false);
    if (!api.getAcademicProfile) { setProfileLoaded(true); setProfileError(true); return; }
    api.getAcademicProfile(signal).then((result) => {
      if (signal?.aborted) return;
      setProfileLoaded(true);
      if (result.ok) { setAcademicProfile(result.value); setProfileError(false); }
      else { setProfileError(true); if (result.error.status === 401 || result.error.status === 403) setProfileMessage(t.login); }
    }).catch(() => { if (!signal?.aborted) { setProfileLoaded(true); setProfileError(true); } });
  }, [api, t]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    // queryKey is the serialized server query; filters carry the same values into the adapter.
    api.search(filters, controller.signal).then((result) => {
      if (controller.signal.aborted) return;
      if (result.ok) setCatalog(result.value);
      else { setCatalog(null); setMessage(errorText(result.error, t)); }
      setLoading(false);
    }).catch(() => { if (!controller.signal.aborted) { setCatalog(null); setMessage(t.error); setLoading(false); } });
    return () => controller.abort();
  }, [api, queryKey, locale, catalogReload]);

  useEffect(() => {
    const controller = new AbortController();
    loadFavorites(controller.signal);
    loadApplications(controller.signal);
    loadAcademicProfile(controller.signal);
    return () => controller.abort();
  }, [loadFavorites, loadApplications, loadAcademicProfile]);

  useEffect(() => {
    const dialog = mobileFilterDialogRef.current;
    if (!dialog) return;
    if (mobileFiltersOpen) {
      if (!dialog.open) {
        if (typeof dialog.showModal === "function") dialog.showModal();
        else dialog.setAttribute("open", "");
      }
      dialog.querySelector<HTMLElement>("[data-mobile-filter-close]")?.focus();
      return;
    }
    if (dialog.open) {
      if (typeof dialog.close === "function") dialog.close();
      else dialog.removeAttribute("open");
      mobileFilterTriggerRef.current?.focus();
    }
  }, [mobileFiltersOpen]);

  const facets = catalog?.facets;
  const programTypeOptions = [...new Set([
    ...(facets?.program_types ?? []),
    ...(catalog?.records.map((record) => record.program.catalog_type) ?? []),
  ])].filter((type) => PROGRAM_TYPES.includes(type));
  const budgetMinimum = facets?.annual_tuition_cny?.min ?? null;
  const budgetMaximum = facets?.annual_tuition_cny?.max ?? null;
  const budgetSpan = budgetMinimum !== null && budgetMaximum !== null ? budgetMaximum - budgetMinimum : 0;
  const hasBudgetRange = budgetMinimum !== null && budgetMaximum !== null && budgetSpan > 0;
  const canClearFilters = hasActiveFilters(filters) || Boolean(universityTermInput.trim() || programTermInput.trim());
  const favoriteReferences = [...favorites].map((key) => {
    const separator = key.indexOf("\u0000");
    const publicId = key.slice(0, separator);
    const programRef = key.slice(separator + 1);
    const record = catalog?.records.find((candidate) => favoriteKey(candidate.public_id, candidate.program.program_ref) === key);
    return { key, publicId, programRef, label: record ? `${localized(record.university_name, locale)} · ${localized(record.program.name, locale)}` : `${publicId}${programRef ? ` · ${programRef}` : ""}` };
  });
  const locationFacetLabel = (value: string) => localized(facets?.location_labels?.[value] || {}, locale) || value;
  const selectedChoices = useMemo(() => {
    const map: { key: string; value: string; label: string }[] = [];
    filters.searchTerms.forEach((value) => map.push({ key: "search", value, label: value }));
    filters.provinces.forEach((value) => map.push({ key: "provinces", value, label: locationFacetLabel(value) }));
    filters.cities.forEach((value) => map.push({ key: "cities", value, label: locationFacetLabel(value) }));
    if (filters.programType) map.push({ key: "programType", value: filters.programType, label: t.programTypes[filters.programType as keyof typeof t.programTypes] ?? filters.programType });
    filters.majors.forEach((value) => map.push({ key: "majors", value, label: value }));
    filters.languages.forEach((value) => map.push({ key: "languages", value, label: languageLabel(value, locale) }));
    filters.intake.forEach((value) => map.push({ key: "intake", value, label: value }));
    if (filters.minAnnualCny !== null || filters.maxAnnualCny !== null) map.push({ key: "budget", value: "budget", label: budgetMinimum !== null && budgetMaximum !== null ? `${formatCny(filters.minAnnualCny ?? budgetMinimum, locale)}–${formatCny(filters.maxAnnualCny ?? budgetMaximum, locale)}` : t.noFacetOptions });
    if (filters.sort !== "recommended") map.push({ key: "sort", value: "sort", label: filters.sort === "price_asc" ? t.lowPrice : filters.sort === "price_desc" ? t.highPrice : filters.sort === "eligibility" ? t.eligibilitySort : t.popularity });
    return map;
  }, [filters, locale, t, budgetMinimum, budgetMaximum, facets]);

  const updateMulti = (field: "provinces" | "cities" | "majors" | "languages" | "intake", value: string) => setFilters((previous) => toggleFilterValue(previous, field, value));
  const submitSearchTerms = (event: FormEvent) => {
    event.preventDefault();
    setFilters((previous) => {
      let next = previous;
      if (universityTermInput.trim()) next = addSearchTerm(next, universityTermInput);
      if (programTermInput.trim()) next = addSearchTerm(next, programTermInput);
      return next;
    });
    setUniversityTermInput("");
    setProgramTermInput("");
  };
  const clearFilters = () => { setFilters(createEmptyFilters()); setUniversityTermInput(""); setProgramTermInput(""); };

  const renderBrowseOptions = (programTypeId: string) => <div className="university-filter-options">
    <CheckboxGroup displayValue={locationFacetLabel} label={t.location} values={facets?.provinces ?? []} emptyText={t.noFacetOptions} selected={filters.provinces} onToggle={(value) => updateMulti("provinces", value)} />
    <CheckboxGroup displayValue={locationFacetLabel} label={t.city} values={facets?.cities ?? []} emptyText={t.noFacetOptions} selected={filters.cities} onToggle={(value) => updateMulti("cities", value)} />
    <label className="university-select-label" htmlFor={programTypeId}>{t.type}<select id={programTypeId} value={filters.programType} disabled={programTypeOptions.length === 0} onChange={(event) => { const value = event.currentTarget.value; setFilters((previous) => setProgramType(previous, value)); }}>
      <option value="">{t.allTypes}</option>{programTypeOptions.map((type) => <option value={type} key={type}>{t.programTypes[type as keyof typeof t.programTypes]}</option>)}
    </select></label>
    {programTypeOptions.length === 0 && <p className="university-filter-empty">{t.noFacetOptions}</p>}
    {MAJOR_PROGRAM_TYPES.has(filters.programType) && <CheckboxGroup label={t.major} values={facets?.majors ?? []} emptyText={t.noFacetOptions} selected={filters.majors} onToggle={(value) => updateMulti("majors", value)} />}
    {LANGUAGE_PROGRAM_TYPES.has(filters.programType) && <CheckboxGroup displayValue={value => languageLabel(value, locale)} label={t.language} values={facets?.languages ?? []} emptyText={t.noFacetOptions} selected={filters.languages} onToggle={(value) => updateMulti("languages", value)} />}
    <CheckboxGroup label={t.intake} values={facets?.intakes ?? []} emptyText={t.noFacetOptions} selected={filters.intake} onToggle={(value) => updateMulti("intake", value)} />
    <fieldset className="university-budget-filter">
      <legend>{t.budget}</legend>
      {hasBudgetRange && budgetMinimum !== null && budgetMaximum !== null ? <>
        <p className="university-filter-help">{t.tuitionScope}</p>
        <div className="university-budget-values"><span>{t.min}: {formatCny(filters.minAnnualCny ?? budgetMinimum, locale)}</span><span>{t.max}: {formatCny(filters.maxAnnualCny ?? budgetMaximum, locale)}</span></div>
        <div className="university-range">
          <input aria-label={`${t.budget} ${t.min}`} type="range" min={budgetMinimum} max={budgetMaximum} step="1000" value={filters.minAnnualCny ?? budgetMinimum} onChange={(event) => { const value = Number(event.currentTarget.value); setFilters((previous) => setAnnualBudget(previous, Math.min(value, previous.maxAnnualCny ?? budgetMaximum), previous.maxAnnualCny ?? budgetMaximum, { min: budgetMinimum, max: budgetMaximum })); }} />
          <input aria-label={`${t.budget} ${t.max}`} type="range" min={budgetMinimum} max={budgetMaximum} step="1000" value={filters.maxAnnualCny ?? budgetMaximum} onChange={(event) => { const value = Number(event.currentTarget.value); setFilters((previous) => setAnnualBudget(previous, previous.minAnnualCny ?? budgetMinimum, Math.max(value, previous.minAnnualCny ?? budgetMinimum), { min: budgetMinimum, max: budgetMaximum })); }} />
        </div>
      </> : budgetMinimum !== null && budgetMaximum !== null ? <p className="university-filter-help">{formatCny(budgetMinimum, locale)}</p> : <p className="university-filter-empty">{t.noFacetOptions}</p>}
    </fieldset>
  </div>;

  const handleSaveAcademicProfile = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const values = Object.fromEntries(form.entries());
    const built = buildAcademicProfile(values, academicProfile?.profile ?? null);
    if (!built.ok) { setProfileMessage(t.profileValidationError); return; }
    setProfileBusy(true); setProfileMessage("");
    try {
      const result = await api.saveAcademicProfile(built.profile, academicProfile?.revision ?? 0);
      if (!result.ok) { setProfileMessage(result.error.status === 409 ? t.profileConflict : result.error.status === 401 || result.error.status === 403 ? t.login : t.profileSaveError); return; }
      setAcademicProfile(result.value); setProfileLoaded(true); setProfileError(false); setProfileMessage(t.profileUpdated);
      setEligibilityResults(new Map()); setCatalogReload((value) => value + 1);
    } catch { setProfileMessage(t.profileSaveError); }
    finally { setProfileBusy(false); }
  };

  const handleDeleteAcademicProfile = async () => {
    if (!academicProfile?.profile || !window.confirm(t.deleteProfileConfirm)) return;
    setProfileBusy(true); setProfileMessage("");
    try {
      const result = await api.deleteAcademicProfile(academicProfile.revision);
      if (!result.ok) { setProfileMessage(result.error.status === 409 ? t.profileConflict : result.error.status === 401 || result.error.status === 403 ? t.login : t.profileSaveError); return; }
      setAcademicProfile({ profile: null, revision: 0, updated_at: null }); setProfileMessage(t.profileDeleted);
      setEligibilityResults(new Map()); setCatalogReload((value) => value + 1);
    } catch { setProfileMessage(t.profileSaveError); }
    finally { setProfileBusy(false); }
  };

  const handleEligibility = async (record: UniversityRecordV1) => {
    if (!record.program.program_ref) return;
    const key = compareRecordKey(record);
    if (!profileLoaded || profileError) {
      setProfileMessage(profileError ? t.profileLoadError : t.profileLoading);
      const panel = document.getElementById("university-academic-profile");
      if (panel instanceof HTMLDetailsElement) panel.open = true;
      panel?.scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    }
    if (!academicProfile?.profile) {
      setProfileMessage(t.eligibilityRequiresProfile);
      const panel = document.getElementById("university-academic-profile");
      if (panel instanceof HTMLDetailsElement) panel.open = true;
      panel?.scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    }
    if (eligibilityBusy.has(key)) return;
    setEligibilityBusy((previous) => new Set(previous).add(key));
    setEligibilityErrors((previous) => { const next = new Set(previous); next.delete(key); return next; });
    try {
      const result = await api.checkEligibility(record.public_id, record.program.program_ref, academicProfileCandidate(academicProfile.profile));
      if (!result.ok) { setEligibilityErrors((previous) => new Set(previous).add(key)); return; }
      setEligibilityResults((previous) => new Map(previous).set(key, result.value));
    } catch { setEligibilityErrors((previous) => new Set(previous).add(key)); }
    finally { setEligibilityBusy((previous) => { const next = new Set(previous); next.delete(key); return next; }); }
  };

  const toggleComparison = (record: UniversityRecordV1) => {
    const key = compareRecordKey(record);
    const selected = comparison.some((candidate) => compareRecordKey(candidate) === key);
    if (!selected && comparison.length >= MAX_COMPARE_PROGRAMS) { setMessage(t.compareLimit); return; }
    setComparison((previous) => toggleComparedRecord(previous, record));
  };

  const handleSetFavorite = async (publicId: string, programRef: string, favorite: boolean) => {
    const key = favoriteKey(publicId, programRef);
    if (favoriteBusy.has(key)) return;
    setFavoriteBusy((previous) => new Set(previous).add(key));
    try {
      const result = await api.setFavorite(publicId, programRef, favorite);
      if (!result.ok) { setMessage(errorText(result.error, t)); return; }
      setFavorites((previous) => { const next = new Set(previous); favorite ? next.add(key) : next.delete(key); return next; });
    } catch {
      setMessage(t.error);
    } finally {
      setFavoriteBusy((previous) => { const next = new Set(previous); next.delete(key); return next; });
    }
  };

  const handleFavorite = (record: UniversityRecordV1) => {
    if (!record.program.program_ref) return;
    const key = favoriteKey(record.public_id, record.program.program_ref);
    return handleSetFavorite(record.public_id, record.program.program_ref, !favorites.has(key));
  };

  const handleInquiry = async (event: FormEvent) => {
    event.preventDefault();
    const [publicId, programRef] = JSON.parse(selectedProgram) as [string, string];
    if (!publicId || !programRef) { setMessage(t.error); return; }
    setBusy(true);
    try {
      const result = await api.submitInquiry({ public_id: publicId, program_ref: programRef, ...(inquiryMessage.trim() ? { message: inquiryMessage.trim() } : {}) });
      if (!result.ok) { setMessage(errorText(result.error, t)); return; }
      setApplications((previous) => [result.value, ...previous.filter((application) => application.id !== result.value.id)]);
      setApplicationsLoaded(true);
      setApplicationsError(false);
      setMessage(t.inquirySent);
      setInquiryMessage("");
    } catch {
      setMessage(t.error);
    } finally {
      setBusy(false);
    }
  };

  return <main className="university-catalog" lang={locale}>
    {synthetic && <p className="university-synthetic-notice" role="status">{universitySyntheticPreview(locale)}</p>}
    <header className="university-catalog-header">
      <h1>{t.title}</h1>
      <p>{t.intro}</p>
    </header>

    <details className="university-academic-profile" id="university-academic-profile">
      <summary>{t.profileTitle}</summary>
      <p>{t.profileIntro}</p>
      {!profileLoaded && <p role="status">{t.profileLoading}</p>}
      {profileLoaded && profileError && <p role="alert">{t.profileLoadError} <button type="button" onClick={() => loadAcademicProfile()}>{t.retry}</button></p>}
      {profileLoaded && !profileError && <>
        {!academicProfile?.profile && <p>{t.profileNoProfile}</p>}
        <form key={academicProfile?.revision ?? 0} onSubmit={handleSaveAcademicProfile}>
          <AcademicProfileFields profile={academicProfile?.profile ?? null} t={t} />
          <div className="university-profile-actions"><button type="submit" disabled={profileBusy}>{profileBusy ? t.favoriteSaving : t.saveProfile}</button>{academicProfile?.profile && <button type="button" disabled={profileBusy} onClick={() => void handleDeleteAcademicProfile()}>{t.deleteProfile}</button>}</div>
        </form>
      </>}
      {profileMessage && <p role="status">{profileMessage}{profileMessage === t.profileConflict && <button type="button" onClick={() => { setProfileMessage(""); loadAcademicProfile(); }}>{t.retry}</button>}</p>}
    </details>

    <div className="university-catalog-layout">
      <div className="university-main-column">
        <section className="university-discovery" aria-label={t.universitySearch}>
          <form className="university-search" onSubmit={submitSearchTerms} role="search">
            <div className="university-search-fields">
              <label className="university-desktop-search-field" htmlFor="university-query">{t.universitySearch}<input id="university-query" value={universityTermInput} placeholder={t.universityPlaceholder} maxLength={100} onChange={(event) => setUniversityTermInput(event.currentTarget.value)} /></label>
              <label className="university-desktop-search-field" htmlFor="university-program-query">{t.programSearch}<input id="university-program-query" value={programTermInput} placeholder={t.programPlaceholder} maxLength={100} onChange={(event) => setProgramTermInput(event.currentTarget.value)} /></label>
              <label className="university-mobile-search-field" htmlFor="university-mobile-query"><span className="university-visually-hidden">{t.mobileSearchLabel}</span><input id="university-mobile-query" value={universityTermInput} placeholder={t.mobileSearchSubmit} maxLength={100} onChange={(event) => setUniversityTermInput(event.currentTarget.value)} /></label>
            </div>
            <p className="university-search-hint">{t.searchHint}</p>
            <button type="submit" className="university-add-search" aria-label={t.mobileSearchSubmit}><span className="university-search-desktop-label">{t.add}</span><span className="university-search-mobile-label">{t.mobileSearchSubmit}</span><span className="university-search-mobile-icon" aria-hidden="true">⌕</span></button>
            <button ref={mobileFilterTriggerRef} type="button" className="university-mobile-filter-trigger" aria-label={selectedChoices.length > 0 ? `${t.filters} · ${selectedChoices.length}` : t.filters} aria-haspopup="dialog" aria-expanded={mobileFiltersOpen} aria-controls="university-mobile-filter-dialog" onClick={() => setMobileFiltersOpen(true)}><svg className="university-mobile-filter-icon" viewBox="0 0 20 20" aria-hidden="true"><path d="M2 3h16l-6.1 7v5.2l-3.8 1.8V10L2 3Z" /></svg><span className="university-mobile-filter-text">{t.filters}</span><span aria-hidden="true">{selectedChoices.length > 0 ? ` · ${selectedChoices.length}` : ""}</span></button>
          </form>
        </section>

        {selectedChoices.length > 0 && <div className="university-active-filters" aria-label={t.filters}>
          {selectedChoices.map((choice) => <button type="button" key={`${choice.key}-${choice.value}`} onClick={() => setFilters((previous) => removeFilter(previous, choice.key, choice.value))} aria-label={`${t.clearTerm}: ${choice.label}`}>
            {choice.label}<span aria-hidden="true"> ×</span>
          </button>)}
        </div>}

    {message && <p className="university-notice" role="status">{message}<button type="button" onClick={() => setMessage("")} aria-label="Dismiss">×</button></p>}

    {comparison.length > 0 && <section className="university-comparison" id="university-comparison" aria-labelledby="university-comparison-title">
      <div className="university-section-heading"><h2 id="university-comparison-title">{t.compareTitle}</h2><span className="university-compare-count">{comparison.length}/{MAX_COMPARE_PROGRAMS}</span><button type="button" onClick={() => setComparison([])}>{t.clearCompare}</button></div>
      {comparison.length < 2 && <p>{t.compareHint}</p>}
      <div className={`university-compare-grid university-compare-grid-count-${comparison.length}`}>{comparison.map((record) => {
        const program = record.program;
        const tuition = program.fees.find((fee) => fee.fee_type === "tuition");
        const annual = tuition?.annual_tuition_cny;
        const duration = program.duration ? (program.duration.min_years === program.duration.max_years ? `${program.duration.min_years} ${t.years}` : `${program.duration.min_years}–${program.duration.max_years} ${t.years}`) : t.unknown;
        return <article className="university-compare-card" key={compareRecordKey(record)}>
          <div className="university-compare-card-heading"><h3>{localized(record.university_name, locale)}<span>{localized(program.name, locale)}</span></h3><button type="button" aria-label={t.removeCompare} onClick={() => toggleComparison(record)}>×</button></div>
          <dl>
            <div><dt>{t.location}</dt><dd>{locationText(record, locale) || t.unknown}</dd></div>
            <div><dt>{t.type}</dt><dd>{(t.programTypes[program.catalog_type as keyof typeof t.programTypes] ?? program.catalog_type) || t.unknown}</dd></div>
            <div><dt>{t.degree}</dt><dd>{degreeLabel(program.degree_level, t) || t.unknown}</dd></div>
            <div><dt>{t.duration}</dt><dd>{duration}</dd></div>
            <div><dt>{t.major}</dt><dd>{program.majors.join(", ") || t.unknown}</dd></div>
            <div><dt>{t.language}</dt><dd>{program.languages.map(value => languageLabel(value, locale)).join(", ") || t.unknown}</dd></div>
            <div><dt>{t.annualTuition}</dt><dd>{annual !== null && annual !== undefined ? `${formatCny(annual, locale)} / ${t.annual}` : t.tuitionUnknown}</dd></div>
            <div><dt>{t.deadlines}</dt><dd>{program.intakes.length ? program.intakes.map((intake) => [intake.intake_label, intake.application_deadline].filter(Boolean).join(" · ") || t.unknown).join("; ") : t.unknown}</dd></div>
          </dl>
        </article>;
      })}</div>
    </section>}

        <section className="university-results" aria-labelledby="university-results-title" aria-busy={loading}>
          <div className="university-results-heading">
            <h2 id="university-results-title">{t.publishedOffers}</h2><span>{catalog?.total ?? 0}</span>
            <div className="university-filter-actions">
              <label className="university-sort-control" htmlFor="university-sort">{t.sort}<select id="university-sort" value={filters.sort} onChange={(event) => { const value = event.currentTarget.value; setFilters((previous) => setSort(previous, value)); }}>
              <option value="recommended">{t.recommended}</option><option value="eligibility">{t.eligibilitySort}</option><option value="price_asc">{t.lowPrice}</option><option value="price_desc">{t.highPrice}</option><option value="popularity">{t.popularity}</option>
              </select></label>
              <button type="button" className="university-compare-selected" aria-label={`${t.compareSelected} (${comparison.length})`} disabled={comparison.length < 2} onClick={() => document.getElementById("university-comparison")?.scrollIntoView({ behavior: "smooth", block: "start" })}><span className="university-compare-full-label">{t.compareSelected}</span><span className="university-compare-short-label">{t.compare}</span> <span aria-hidden="true">({comparison.length})</span></button>
              <button type="button" disabled={!canClearFilters} onClick={clearFilters}>{t.reset}</button>
            </div>
          </div>
          {catalog?.recommendation_notice && <p className="university-recommendation-notice" role="note">{catalog.recommendation_notice === "academic_profile_not_saved" ? t.eligibilityProfileMissingNotice : t.eligibilityProfileNotice}</p>}
          {loading && <p className="university-empty" role="status">{t.loading}</p>}
          {!loading && !catalog?.records.length && <p className="university-empty">{t.empty}</p>}
          <div className="university-program-grid university-offer-card-list">
      {catalog?.records.map((record, index) => {
              const key = favoriteKey(record.public_id, record.program.program_ref);
              const comparisonKey = compareRecordKey(record);
              return <ProgramCard key={record.program.program_ref ? key : `${comparisonKey}\u0000${index}`} record={record} locale={locale} t={t} saved={favorites.has(key)} favoriteBusy={favoriteBusy.has(key)} favoriteDisabled={!favoritesLoaded || favoritesError || !record.program.program_ref} compareSelected={comparison.some((candidate) => compareRecordKey(candidate) === comparisonKey)} compareDisabled={comparison.length >= MAX_COMPARE_PROGRAMS} eligibilityBusy={eligibilityBusy.has(comparisonKey)} eligibilityError={eligibilityErrors.has(comparisonKey)} eligibilityResult={eligibilityResults.get(comparisonKey)} onEligibility={() => void handleEligibility(record)} onCompare={() => toggleComparison(record)} onFavorite={() => void handleFavorite(record)} onAsk={() => { if (!record.program.program_ref) return; setSelectedProgram(JSON.stringify([record.public_id, record.program.program_ref])); document.getElementById("university-inquiry")?.scrollIntoView({ behavior: "smooth", block: "start" }); document.getElementById("university-inquiry-program")?.focus(); }} />;
            })}
          </div>
          {catalog && catalog.total > filters.limit && <nav className="university-pagination" aria-label={t.publishedOffers}>
            <button type="button" disabled={filters.cursor <= 0 || loading} onClick={() => setFilters((previous) => ({ ...previous, cursor: Math.max(0, previous.cursor - previous.limit) }))}>{t.previous}</button>
            <span>{t.page} {page}</span>
            <button type="button" disabled={catalog.next_cursor === null || loading} onClick={() => setFilters((previous) => ({ ...previous, cursor: catalog.next_cursor ?? previous.cursor }))}>{t.next}</button>
          </nav>}
        </section>
      </div>

      <aside className="university-browse" aria-labelledby="university-browse-title">
        <h2 id="university-browse-title">{t.browseBy}</h2>
        {renderBrowseOptions("university-program-type")}
      </aside>
    </div>

    <section className="university-favorites" aria-labelledby="university-favorites-title">
      <div className="university-section-heading"><h2 id="university-favorites-title">{t.favorites}</h2></div>
      {!favoritesLoaded && <p role="status">{t.favoriteLoading}</p>}
      {favoritesLoaded && favoritesError && <p role="alert">{t.favoriteError} <button type="button" onClick={() => loadFavorites()}>{t.retry}</button></p>}
      {favoritesLoaded && !favoritesError && favoriteReferences.length === 0 && <p>{t.noFavorites}</p>}
      {favoritesLoaded && !favoritesError && favoriteReferences.length > 0 && <ul className="university-saved-list">{favoriteReferences.map((favorite) => <li key={favorite.key}><span>{favorite.label}</span><button type="button" disabled={favoriteBusy.has(favorite.key)} aria-busy={favoriteBusy.has(favorite.key)} onClick={() => void handleSetFavorite(favorite.publicId, favorite.programRef, false)}>{favoriteBusy.has(favorite.key) ? t.favoriteSaving : t.unfavorite}</button></li>)}</ul>}
    </section>

    <section className="university-inquiry" id="university-inquiry" aria-labelledby="university-inquiry-title">
      <div><h2 id="university-inquiry-title">{t.request}</h2><p>{t.inquiryHelp}</p><p>{t.messageHint}</p></div>
      <form onSubmit={handleInquiry}>
        <label htmlFor="university-inquiry-program">{t.results}</label>
        <select id="university-inquiry-program" value={selectedProgram} onChange={(event) => setSelectedProgram(event.currentTarget.value)} required>
          <option value="">{catalog?.records.length ? t.inquiryNoProgram : t.noPrograms}</option>
          {catalog?.records.filter((record) => record.program.program_ref).map((record) => <option key={favoriteKey(record.public_id, record.program.program_ref)} value={JSON.stringify([record.public_id, record.program.program_ref])}>{localized(record.university_name, locale)} — {localized(record.program.name, locale)}</option>)}
        </select>
        <label htmlFor="university-inquiry-message">{t.message}</label>
        <textarea id="university-inquiry-message" maxLength={500} value={inquiryMessage} onChange={(event) => setInquiryMessage(event.currentTarget.value)} />
        <button type="submit" disabled={busy || loading || !catalog?.records.some((record) => record.program.program_ref && JSON.stringify([record.public_id, record.program.program_ref]) === selectedProgram)}>{busy ? t.inquirySending : t.apply}</button>
      </form>
    </section>

    <section className="university-applications" aria-labelledby="university-applications-title">
      <h2 id="university-applications-title">{t.history}</h2>
      {!applicationsLoaded && <p role="status">{t.applicationsLoading}</p>}
      {applicationsLoaded && applicationsError && <p role="alert">{t.applicationsError} <button type="button" onClick={() => loadApplications()}>{t.retry}</button></p>}
      {applicationsLoaded && !applicationsError && applications.length === 0 && <p>{t.noHistory}</p>}
      {applicationsLoaded && !applicationsError && applications.length > 0 && <ul>{applications.map((application, index) => {
        const detail = resolveApplicationDetails(application, catalog?.records ?? [], locale, t.unknown);
        const status = presentApplicationStatus(application.status, t);
        const timestamp = formatApplicationTimestamp(application.created_at, locale);
        return <li key={application.id}>
          <span className="university-request-index" aria-hidden="true">{String(index + 1).padStart(2, "0")}</span><span className="university-history-reference">{application.public_id}{application.program_ref ? ` · ${application.program_ref}` : ""}<details><summary>{t.applicationDetails}</summary><dl><div><dt>{t.requestReference}</dt><dd>{detail.requestReference}</dd></div><div><dt>{t.universityLabel}</dt><dd>{detail.university}</dd></div><div><dt>{t.programLabel}</dt><dd>{detail.program}</dd></div></dl></details></span>
          <span className={`university-application-status is-${status.key}`}>{status.label}</span><time dateTime={application.created_at}>{timestamp || t.unknownStatus}</time>
        </li>;
      })}</ul>}
    </section>
    <dialog ref={mobileFilterDialogRef} id="university-mobile-filter-dialog" className="university-mobile-filter-dialog" aria-labelledby="university-mobile-filter-title" onClose={() => setMobileFiltersOpen(false)} onClick={(event) => { if (event.target === event.currentTarget) setMobileFiltersOpen(false); }}>
      <div className="university-mobile-filter-heading"><h2 id="university-mobile-filter-title">{t.browseBy}</h2><button type="button" data-mobile-filter-close onClick={() => setMobileFiltersOpen(false)} aria-label={t.closeFilters}>×</button></div>
      {renderBrowseOptions("university-mobile-program-type")}
      <div className="university-mobile-filter-actions"><button type="button" disabled={!canClearFilters} onClick={clearFilters}>{t.reset}</button><button type="button" className="university-mobile-filter-done" onClick={() => setMobileFiltersOpen(false)}>{t.showResults}</button></div>
    </dialog>
  </main>;
}
