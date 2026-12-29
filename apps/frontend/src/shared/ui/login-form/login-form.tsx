'use client';

import { workspaceSystem } from '@/shared/config/workspace';
import { useRouter } from 'next/navigation';
import React, { useState } from 'react';

import { PreviewIcon } from '@/shared/ui/icons/icons';
import { ApiError } from '@/shared/api/fetcher';
import { useAuth } from '@/shared/auth/use-auth';

import styles from './login-form.module.css';

export function LoginForm(): React.JSX.Element {
  const router = useRouter();
  const { login } = useAuth();
  const pending = React.useRef(false);
  const passwordInputId = React.useId();

  const [form, setForm] = useState({
    login: '',
    password: '',
  });
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleSubmit = async (
    event: React.FormEvent<HTMLFormElement>,
  ): Promise<void> => {
    event.preventDefault();
    if (pending.current) return;
    pending.current = true;
    setError(null);
    setIsSubmitting(true);

    try {
      await login(form);
      router.replace('/dashboard');
    } catch (cause) {
      setError(cause instanceof ApiError && cause.statusCode === 401
        ? 'Не удалось войти. Проверьте логин и пароль.'
        : 'Не удалось завершить вход. Повторите попытку через минуту.');
    } finally {
      pending.current = false;
      setIsSubmitting(false);
    }
  };

  return (
    <form className={styles.form} data-workspace={workspaceSystem || undefined} onSubmit={handleSubmit} onChange={() => setError(null)} aria-busy={isSubmitting}>
      <h1 className={styles.title}>{workspaceSystem ? 'Вход в CRM' : 'Вход'}</h1>

      <div className={styles.fields}>
        <label className={styles.field}>
          <span>Логин</span>
          <input
            name="login"
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            value={form.login}
            onChange={(event) =>
              setForm((prev) => ({ ...prev, login: event.target.value }))
            }
            placeholder="Введите логин"
            required
          />
        </label>

        <div className={styles.field}>
          <label htmlFor={passwordInputId}>Пароль</label>
          <span className={styles.passwordControl}>
            <input
              id={passwordInputId}
              name="password"
              type={showPassword ? 'text' : 'password'}
              autoComplete="current-password"
              value={form.password}
              onChange={(event) =>
                setForm((prev) => ({ ...prev, password: event.target.value }))
              }
              placeholder="Введите пароль"
              required
            />
            <button
              type="button"
              className={styles.passwordToggle} aria-pressed={showPassword}
              onClick={() => setShowPassword((value) => !value)}
              aria-label={showPassword ? 'Скрыть пароль' : 'Показать пароль'}
            >
              {workspaceSystem ? <PreviewIcon size={18} /> : showPassword ? 'Скрыть' : 'Показать'}
            </button>
          </span>
        </div>
      </div>

      {error ? (
        <div className={styles.error} role="alert">
          {error}
        </div>
      ) : null}

      <button
        type="submit"
        className={styles.submit}
        disabled={isSubmitting || !form.login.trim() || !form.password}
      >
        {isSubmitting ? 'Входим…' : 'Войти'}
      </button>

      <div className={styles.footer}>Доступ только для сотрудников компании.</div>
    </form>
  );
}
