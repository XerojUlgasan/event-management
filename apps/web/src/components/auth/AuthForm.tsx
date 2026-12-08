import {
  Button,
  FormField,
  GoogleMark,
  Icon,
  Input,
  InputGroup,
  Tabs,
  useNotifications,
} from "@event-management/ui";
import {
  MAX_DISPLAY_NAME_LENGTH,
  MAX_EMAIL_LENGTH,
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
} from "@event-management/contracts/limits/auth";
import {
  isValidPersonName,
  personNameValidationMessage,
  sanitizePersonNameInput,
} from "@event-management/contracts/person-name";
import {
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type SubmitEvent,
} from "react";
import { firebaseConfigured, useAuth } from "../../lib/auth/AuthProvider";

export type AuthMode = "signin" | "register";

export function AuthForm({
  initialMode = "signin",
  showPageIntro = false,
  organizerLogin = false,
  onSubmittingChange,
  children,
}: {
  initialMode?: AuthMode;
  showPageIntro?: boolean;
  organizerLogin?: boolean;
  onSubmittingChange?: (pending: boolean) => void;
  children?: ReactNode;
}) {
  const { notifyError } = useNotifications();
  const {
    signIn,
    signUp,
    signInWithGoogle,
    signInWithFirebase,
    error,
    clearError,
  } = useAuth();
  const [useFirebase, setUseFirebase] = useState(false);
  const [mode, setMode] = useState<AuthMode>(initialMode);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [nameTouched, setNameTouched] = useState(false);
  const [formError, setFormError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const nameError =
    mode === "register" && nameTouched
      ? personNameValidationMessage(name)
      : undefined;

  const errorSummary = useRef<HTMLDivElement>(null);
  const message = formError || error;

  useEffect(() => {
    if (message) errorSummary.current?.focus();
  }, [message]);

  const changeMode = (next: AuthMode) => {
    setMode(next);
    setUseFirebase(false);
    setFormError("");
    setConfirmPassword("");
    setShowPassword(false);
    clearError();
  };

  const setPending = (pending: boolean) => {
    setSubmitting(pending);
    onSubmittingChange?.(pending);
  };

  const submit = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFormError("");
    clearError();

    if (mode === "register") {
      setNameTouched(true);

      if (!isValidPersonName(name)) {
        setFormError(
          notifyError(
            personNameValidationMessage(name) || "Enter a valid name.",
          ),
        );

        return;
      }

      if (password.length < MIN_PASSWORD_LENGTH) {
        setFormError(
          notifyError(
            `Use a password with at least ${MIN_PASSWORD_LENGTH} characters.`,
          ),
        );

        return;
      }

      if (password !== confirmPassword) {
        setFormError(notifyError("Passwords do not match."));

        return;
      }
    }

    setPending(true);

    try {
      if (mode === "register") {
        await signUp(name.trim(), email.trim(), password);
      } else {
        await (useFirebase ? signInWithFirebase : signIn)(
          email.trim(),
          password,
        );
      }
    } catch {
      // The auth provider exposes the friendly error message.
    } finally {
      setPending(false);
    }
  };

  const continueWithGoogle = async () => {
    setFormError("");
    clearError();
    setPending(true);

    try {
      await signInWithGoogle();
    } catch {
      // The auth provider exposes the friendly error message.
    } finally {
      setPending(false);
    }
  };

  return (
    <>
      {!showPageIntro && (
        <Tabs
          className="auth-mode-tabs"
          variant="segmented"
          role="group"
          aria-label="Account access"
          active={mode}
          items={[
            { value: "signin", label: "Sign in", disabled: submitting },
            {
              value: "register",
              label: "Create account",
              disabled: submitting,
            },
          ]}
          onChange={(value) => {
            if (value === "signin" || value === "register") changeMode(value);
          }}
        />
      )}
      {showPageIntro && (
        <>
          <h1 className="login-title">
            {mode === "register" ? "Create your account" : "Sign in to SALIKHA"}
          </h1>
          <p className="login-intro">
            {organizerLogin
              ? "Use your SALIKHA account to open or set up a workspace."
              : mode === "register"
                ? "Use one account for your events and your business."
                : "Open My Events to view your bookings and inquiries."}
          </p>
        </>
      )}
      {children}
      <form className="login-form" onSubmit={submit}>
        {mode === "register" && (
          <FormField
            label="Full name"
            error={nameError}
            description="Letters, spaces, hyphens, and apostrophes only."
          >
            {(field) => (
              <InputGroup>
                <Icon name="users" size={16} />
                <Input
                  {...field}
                  variant="plain"
                  name="name"
                  autoComplete="name"
                  maxLength={MAX_DISPLAY_NAME_LENGTH}
                  value={name}
                  onChange={(event) => {
                    setName(sanitizePersonNameInput(event.target.value));
                    setFormError("");
                    clearError();
                  }}
                  onBlur={() => setNameTouched(true)}
                  placeholder="Your name"
                  required
                />
              </InputGroup>
            )}
          </FormField>
        )}
        <FormField label="Email address">
          {(field) => (
            <InputGroup>
              <Icon name="users" size={16} />
              <Input
                {...field}
                variant="plain"
                name="email"
                type="email"
                spellCheck={false}
                autoComplete="email"
                maxLength={MAX_EMAIL_LENGTH}
                value={email}
                onChange={(event) => {
                  setEmail(event.target.value);
                  setFormError("");
                  clearError();
                }}
                placeholder="you@example.com"
                required
              />
            </InputGroup>
          )}
        </FormField>
        <FormField label="Password">
          {(field) => (
            <InputGroup>
              <Icon name="settings" size={16} />
              <Input
                {...field}
                variant="plain"
                name="password"
                type={showPassword ? "text" : "password"}
                autoComplete={
                  mode === "register" ? "new-password" : "current-password"
                }
                value={password}
                onChange={(event) => {
                  setPassword(event.target.value);
                  setFormError("");
                  clearError();
                }}
                minLength={
                  mode === "register" ? MIN_PASSWORD_LENGTH : undefined
                }
                maxLength={
                  mode === "signin" && useFirebase ? 4096 : MAX_PASSWORD_LENGTH
                }
                placeholder={
                  mode === "register"
                    ? `At least ${MIN_PASSWORD_LENGTH} characters`
                    : "Your password"
                }
                required
              />
              <Button
                size="small"
                variant="light"
                type="button"
                aria-label={showPassword ? "Hide password" : "Show password"}
                onClick={() => setShowPassword(!showPassword)}
              >
                {showPassword ? "Hide" : "Show"}
              </Button>
            </InputGroup>
          )}
        </FormField>
        {mode === "register" && (
          <FormField label="Confirm password">
            {(field) => (
              <InputGroup>
                <Icon name="settings" size={16} />
                <Input
                  {...field}
                  variant="plain"
                  type={showPassword ? "text" : "password"}
                  name="confirmPassword"
                  autoComplete="new-password"
                  maxLength={MAX_PASSWORD_LENGTH}
                  value={confirmPassword}
                  onChange={(event) => {
                    setConfirmPassword(event.target.value);
                    setFormError("");
                    clearError();
                  }}
                  placeholder="Repeat your password"
                  required
                />
              </InputGroup>
            )}
          </FormField>
        )}

        {mode === "signin" && firebaseConfigured && (
          <label className="auth-existing-account">
            <Input
              variant="plain"
              type="checkbox"
              checked={useFirebase}
              disabled={submitting}
              onChange={(event) => {
                setUseFirebase(event.target.checked);
                clearError();
              }}
            />
            Use my existing Firebase email account
          </label>
        )}

        {message && (
          <div
            ref={errorSummary}
            className="login-error"
            role="alert"
            tabIndex={-1}
          >
            <Icon name="alert" size={16} />
            <span>{message}</span>
          </div>
        )}

        <Button
          variant="primary"
          type="submit"
          className="login-submit"
          disabled={submitting}
        >
          {submitting
            ? mode === "register"
              ? "Creating account…"
              : "Signing in…"
            : mode === "register"
              ? "Create account"
              : "Sign in"}
        </Button>
      </form>

      {firebaseConfigured && (
        <>
          <div className="auth-divider">
            <span>or continue with</span>
          </div>

          <Button
            variant="secondary"
            type="button"
            className="google-button"
            onClick={continueWithGoogle}
            disabled={submitting}
          >
            <GoogleMark className="google-icon" />
            Continue with Google
          </Button>
        </>
      )}
      {showPageIntro && (
        <div className="login-account-action">
          <span>
            {mode === "register"
              ? "Already have an account?"
              : "New to SALIKHA?"}
          </span>
          <Button
            variant="link"
            onClick={() =>
              changeMode(mode === "register" ? "signin" : "register")
            }
            disabled={submitting}
          >
            {mode === "register" ? "Sign in" : "Create an account"}
          </Button>
        </div>
      )}
    </>
  );
}
