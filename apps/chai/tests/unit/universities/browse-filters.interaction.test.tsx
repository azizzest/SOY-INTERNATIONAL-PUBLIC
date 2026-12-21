import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { UniversityCatalog } from "../../../src/features/universities/UniversityCatalog";
import { toUniversityQueryV1, type CatalogFilters } from "../../../src/features/universities/catalog-model.mjs";
import type { UniversityApiV1 } from "../../../src/features/universities/api";
import type { UniversityCatalogV1, UniversityRecordV1 } from "../../../src/features/universities/schema.mjs";
import { browseFixtureFacets, browseFixtureRecords } from "../../fixtures/universities/public-catalog";

afterEach(() => cleanup());

function matches(record: UniversityRecordV1, query: Record<string, string | number>) {
  const selected = (key: string) => typeof query[key] === "string" ? String(query[key]).split("|") : [];
  const price = record.program.fees[0]?.annual_tuition_cny ?? null;
  return (!query.province || selected("province").includes(record.province))
    && (!query.city || selected("city").includes(record.city))
    && (!query.program_type || query.program_type === record.program.catalog_type)
    && (!query.major || selected("major").some((value) => record.program.majors.includes(value)))
    && (!query.language || selected("language").some((value) => record.program.languages.includes(value)))
    && (!query.intake || selected("intake").some((value) => record.program.intakes.some((item) => item.intake_label === value)))
    && (query.min_annual_tuition === undefined || (price !== null && price >= Number(query.min_annual_tuition)))
    && (query.max_annual_tuition === undefined || (price !== null && price <= Number(query.max_annual_tuition)));
}

function makeApi(searchCalls: Record<string, string | number>[], empty = false): UniversityApiV1 {
  return {
    search: vi.fn(async (filters: CatalogFilters) => {
      const query = toUniversityQueryV1(filters);
      searchCalls.push(query);
      const visible = empty ? [] : browseFixtureRecords.filter((record) => matches(record, query));
      const value: UniversityCatalogV1 = {
        records: visible, total: visible.length, facets: empty
          ? { provinces: [], cities: [], program_types: [], majors: [], languages: [], intakes: [], annual_tuition_cny: { min: null, max: null } }
          : browseFixtureFacets,
        cursor: 0, limit: 12, next_cursor: null, recommendation_notice: null,
      };
      return { ok: true as const, value };
    }),
    listFavorites: vi.fn(async () => ({ ok: true as const, value: [] })),
    setFavorite: vi.fn(async () => ({ ok: true as const, value: undefined })),
    listApplications: vi.fn(async () => ({ ok: true as const, value: [] })),
    submitInquiry: vi.fn(async () => { throw new Error("Submission must not run in this filter test"); }),
    getAcademicProfile: vi.fn(async () => ({ ok: true as const, value: { profile: null, revision: 0, updated_at: null } })),
    saveAcademicProfile: vi.fn(async () => { throw new Error("Profile writes are outside this filter test"); }),
    deleteAcademicProfile: vi.fn(async () => { throw new Error("Profile writes are outside this filter test"); }),
    checkEligibility: vi.fn(async () => { throw new Error("Eligibility checks are outside this filter test"); }),
  } as unknown as UniversityApiV1;
}

function renderSyntheticCatalog(api: UniversityApiV1) {
  return render(<>
    <p role="note">SYNTHETIC FIXTURE PREVIEW · NOT LIVE DATA</p>
    <UniversityCatalog api={api} locale="en" />
  </>);
}

it("combines Browse by filters, applies verified price bounds, and clears one or all selections", async () => {
  const user = userEvent.setup();
  const calls: Record<string, string | number>[] = [];
  const api = makeApi(calls);
  renderSyntheticCatalog(api);

  expect(screen.getByRole("note").textContent).toContain("SYNTHETIC FIXTURE PREVIEW · NOT LIVE DATA");
  await screen.findByText("Synthetic Biology Program");
  const card = screen.getByRole("heading", { name: "Synthetic University" }).closest(".university-program") as HTMLElement;
  expect(card.querySelector(".university-tuition strong")?.textContent).toMatch(/CN¥30,000 \/ year/);
  expect(card.querySelector(".university-offer-intake")?.textContent).toMatch(/Fall 2027 · 2027-06-01/);
  const browse = screen.getByRole("complementary", { name: "Browse by" });
  const provinceGroup = within(browse).getByRole("group", { name: "Province" });
  const cityGroup = within(browse).getByRole("group", { name: "City" });
  await user.click(within(provinceGroup).getByLabelText("Zhejiang"));
  await user.click(within(provinceGroup).getByLabelText("Jiangsu"));
  await user.click(within(cityGroup).getByLabelText("Hangzhou"));
  await user.selectOptions(within(browse).getByLabelText("Program type"), "bachelor");
  const majorGroup = within(browse).getByRole("group", { name: "Major" });
  const languageGroup = within(browse).getByRole("group", { name: "Teaching language" });
  const intakeGroup = within(browse).getByRole("group", { name: "Available intake" });
  await user.click(within(majorGroup).getByLabelText("Biology"));
  await user.click(within(languageGroup).getByLabelText("English"));
  await user.click(within(intakeGroup).getByLabelText("Fall 2027"));
  fireEvent.change(within(browse).getByRole("slider", { name: /Maximum/ }), { target: { value: "40000" } });

  await waitFor(() => expect(calls.at(-1)).toMatchObject({
    province: "Zhejiang|Jiangsu", city: "Hangzhou", program_type: "bachelor", major: "Biology", language: "English",
    intake: "Fall 2027", max_annual_tuition: 40000,
  }));
  expect(screen.getByText("Synthetic Biology Program")).toBeTruthy();
  expect(screen.queryByText("Synthetic Chemistry Program")).toBeNull();

  await user.click(screen.getByRole("button", { name: "Remove search term: Zhejiang" }));
  await waitFor(() => expect(calls.at(-1)?.province).toBe("Jiangsu"));

  await user.click(screen.getByRole("button", { name: "Clear filters" }));
  await waitFor(() => expect(calls.at(-1)).not.toHaveProperty("province"));
  expect(calls.at(-1)).not.toHaveProperty("city");
  expect(calls.at(-1)).not.toHaveProperty("program_type");
  expect(calls.at(-1)).not.toHaveProperty("intake");
  expect(calls.at(-1)).not.toHaveProperty("min_annual_tuition");
  expect(calls.at(-1)).not.toHaveProperty("max_annual_tuition");
  await screen.findByText("Synthetic Chemistry Program");
});

it("opens the mobile Browse drawer, applies filters, and returns to results", async () => {
  const user = userEvent.setup();
  const calls: Record<string, string | number>[] = [];
  const api = makeApi(calls);
  renderSyntheticCatalog(api);

  await user.click(screen.getByRole("button", { name: "Filters" }));
  const dialog = await screen.findByRole("dialog", { name: "Browse by" });
  const cityGroup = within(dialog).getByRole("group", { name: "City" });
  await user.click(within(cityGroup).getByLabelText("Nanjing"));
  await waitFor(() => expect(calls.at(-1)?.city).toBe("Nanjing"));
  expect(screen.getByText("Synthetic Chemistry Program")).toBeTruthy();
  await user.click(within(dialog).getByRole("button", { name: "Show results" }));
  await waitFor(() => expect(dialog.hasAttribute("open")).toBe(false));
});

it("keeps the empty-catalog state honest and disables data-dependent Browse by options", async () => {
  const calls: Record<string, string | number>[] = [];
  const api = makeApi(calls, true);
  renderSyntheticCatalog(api);

  expect(await screen.findByText("No programs match these filters.")).toBeTruthy();
  expect(screen.getByRole("note").textContent).toContain("NOT LIVE DATA");
  const browse = screen.getByRole("complementary", { name: "Browse by" });
  expect((within(browse).getByLabelText("Program type") as HTMLSelectElement).disabled).toBe(true);
  expect(within(browse).queryByRole("slider", { name: /Minimum/ })).toBeNull();
});

it("shows canonical legacy offers without inventing program refs or issuing unsupported writes", async () => {
  const calls: Record<string, string | number>[] = [];
  const api = makeApi(calls);
  const legacyRecord: UniversityRecordV1 = {
    ...browseFixtureRecords[0]!,
    program: { ...browseFixtureRecords[0]!.program, program_ref: null, soy_program_code: "SOY-PUBLIC-CODE-01" },
  };
  api.search = vi.fn(async () => ({ ok: true as const, value: {
    records: [legacyRecord], total: 1, facets: browseFixtureFacets, cursor: 0, limit: 12, next_cursor: null, recommendation_notice: null,
  } }));
  renderSyntheticCatalog(api);

  expect(await screen.findByText("Synthetic Biology Program")).toBeTruthy();
  const card = screen.getByRole("heading", { name: "Synthetic University" }).closest(".university-program") as HTMLElement;
  expect(card.querySelector(".university-tuition strong")?.textContent).toMatch(/CN¥30,000 \/ year/);
  expect(card.querySelector(".university-offer-intake")?.textContent).toMatch(/Fall 2027/);
  expect(within(card).queryByRole("button", { name: "Save program" })).toBeNull();
  expect(within(card).queryByRole("button", { name: "Request information" })).toBeNull();
  expect(within(card).queryByRole("button", { name: "Check eligibility" })).toBeNull();
  await userEvent.setup().click(within(card).getByRole("button", { name: "Compare" }));
  expect(screen.getByText("1/3")).toBeTruthy();
  expect(api.setFavorite).not.toHaveBeenCalled();
  expect(api.submitInquiry).not.toHaveBeenCalled();
  expect(api.checkEligibility).not.toHaveBeenCalled();
});

it("switches catalogue languages without changing programme identity or losing source fallbacks", async () => {
  const calls: Record<string, string | number>[] = [];
  const api = makeApi(calls);
  const source = structuredClone(browseFixtureRecords[0]);
  source.university_name = { en: "Fixture University", ru: "Университет", tj: "Донишгоҳ" };
  source.program.name = { en: "Fixture programme", ru: "Учебная программа", tj: "Барномаи санҷишӣ" };
  source.program.languages = ["English"];
  source.program.fees[0].fee_period = "semester";
  source.program.degree_level = "Bachelor";
  source.source_facts = [
    { field: "duration", text: "Two years", text_i18n: { en: "Two years", ru: "Два года", tj: "Ду сол" } },
    { field: "other", text: "Untranslated source" }
  ];
  source.location_i18n = { country: { en: "China", ru: "Китай", tj: "Чин" } };
  vi.mocked(api.search).mockImplementation(async filters => { calls.push(toUniversityQueryV1(filters)); return { ok: true as const, value: {
    records: [source], total: 1, facets: {...browseFixtureFacets, location_labels: {Zhejiang: {en: "Zhejiang", ru: "Чжэцзян", tj: "Чжэцзян"}}}, cursor: 0, limit: 12, next_cursor: null, recommendation_notice: null
  }}; });
  const view = render(<UniversityCatalog api={api} locale="en" />);
  await screen.findByText("Fixture programme");
  view.rerender(<UniversityCatalog api={api} locale="ru" />);
  await screen.findByText("Учебная программа");
  expect(screen.getByText("Два года").getAttribute("lang")).toBe("ru");
  expect(screen.getByText(/английский/)).toBeTruthy();
  expect(screen.getByText(/семестр/)).toBeTruthy();
  await userEvent.setup().click(screen.getAllByLabelText("Чжэцзян")[0]);
  await waitFor(() => expect(calls.at(-1)?.province).toBe("Zhejiang"));
  view.rerender(<UniversityCatalog api={api} locale="tg" />);
  await screen.findByText("Барномаи санҷишӣ");
  expect(screen.getByText("Ду сол").getAttribute("lang")).toBe("tg");
  expect(screen.getByText("Untranslated source").getAttribute("lang")).toBe("en");
  expect(source.program.soy_program_code).toBe(browseFixtureRecords[0].program.soy_program_code);
});
