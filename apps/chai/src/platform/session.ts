import type { ApiClient, ApiError, CsrfTokenProvider, Result } from "../../contracts/core";
import type { SoyLoginRequest, SoyLoginResponse, SoyMeResponse, SoyRegisterRequest, SoyRegisterResponse } from "../../contracts/soy-v1";
import { soyLoginDecoder, soyMeDecoder, soyOkDecoder, soyRegisterDecoder, soyRenewDecoder } from "../api-client/decoders";

export interface SessionState {
  readonly status: "loading" | "anonymous" | "authenticated" | "unavailable" | "error";
  readonly user: SoyMeResponse["user"] | null;
  readonly onboarding: SoyMeResponse["onboarding"] | null;
  readonly renewalDue: boolean;
  readonly error?: ApiError;
}

const INITIAL_STATE: SessionState = { status: "loading", user: null, onboarding: null, renewalDue: false };

export class SessionController implements CsrfTokenProvider {
  private state: SessionState = INITIAL_STATE;
  private csrfToken: string | null = null;
  private readonly listeners = new Set<() => void>();

  constructor(private readonly api: ApiClient) {}

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  readonly getSnapshot = (): SessionState => this.state;

  private publish(state: SessionState): void {
    this.state = state;
    this.listeners.forEach((listener) => listener());
  }

  async getSessionBoundToken(_signal?: AbortSignal): Promise<string | null> { return this.csrfToken; }

  async refresh(signal?: AbortSignal): Promise<Result<SessionState>> {
    this.publish({ ...this.state, status: "loading", error: undefined });
    const result = await this.api.request("/api/v1/me", { signal }, soyMeDecoder);
    if (!result.ok) {
      if (result.error.status === 401 || result.error.kind === "unauthenticated") {
        this.csrfToken = null;
        const anonymous: SessionState = { status: "anonymous", user: null, onboarding: null, renewalDue: false };
        this.publish(anonymous);
        return { ok: true, value: anonymous };
      }
      if (result.error.code === "CHAI_API_NOT_ENABLED") {
        this.csrfToken = null;
        const unavailable: SessionState = { status: "unavailable", user: null, onboarding: null, renewalDue: false, error: result.error };
        this.publish(unavailable);
        return { ok: false, error: result.error };
      }
      const failed: SessionState = { status: "error", user: null, onboarding: null, renewalDue: false, error: result.error };
      this.publish(failed);
      return { ok: false, error: result.error };
    }
    this.csrfToken = result.value.csrf_token;
    const authenticated: SessionState = {
      status: "authenticated", user: result.value.user, onboarding: result.value.onboarding, renewalDue: result.value.renewal_due,
    };
    this.publish(authenticated);
    if (authenticated.renewalDue) await this.renew(signal);
    return { ok: true, value: authenticated };
  }

  async login(input: SoyLoginRequest, signal?: AbortSignal): Promise<Result<SoyLoginResponse>> {
    const result = await this.api.request("/api/v1/auth/login", { method: "POST", body: input, signal }, soyLoginDecoder);
    if (result.ok) {
      this.csrfToken = result.value.csrf_token;
      await this.refresh(signal);
    }
    return result;
  }

  async register(input: SoyRegisterRequest, signal?: AbortSignal): Promise<Result<SoyRegisterResponse>> {
    return this.api.request("/api/v1/auth/register", { method: "POST", body: input, signal }, soyRegisterDecoder);
  }

  async logout(signal?: AbortSignal): Promise<Result<void>> {
    const result = await this.api.request("/api/v1/auth/logout", { method: "POST", signal }, soyOkDecoder);
    if (result.ok || result.error.status === 401) {
      this.csrfToken = null;
      this.publish({ status: "anonymous", user: null, onboarding: null, renewalDue: false });
      return { ok: true, value: undefined };
    }
    return result;
  }

  async renew(signal?: AbortSignal): Promise<Result<void>> {
    const result = await this.api.request("/api/v1/auth/renew", { method: "POST", signal }, soyRenewDecoder);
    if (!result.ok) {
      if (result.error.status === 401) {
        this.csrfToken = null;
        this.publish({ status: "anonymous", user: null, onboarding: null, renewalDue: false });
      }
      return result;
    }
    if (result.value.renewed) this.publish({ ...this.state, renewalDue: false });
    return { ok: true, value: undefined };
  }

  async updateProfile(input: { display_name?: string; language?: "en" | "ru" | "tg"; hsk_level?: "1" | "2" | "3" | "4" }, signal?: AbortSignal): Promise<Result<{ ok: true }>> {
    const result = await this.api.request("/api/v1/me", { method: "PUT", body: input, signal }, soyOkDecoder);
    if (result.ok) await this.refresh(signal);
    return result;
  }
}
