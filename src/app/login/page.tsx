"use client";

import { useState, type FormEvent } from "react";

export default function LoginPage() {
  const [mode, setMode] = useState<"login" | "register">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setPending(true);
    try {
      const response = await fetch(`/api/auth/${mode}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(mode === "register" ? { email, password, name } : { email, password }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        setError(payload.error || "操作失败，请重试。");
        return;
      }
      window.location.href = "/dashboard";
    } catch {
      setError("网络异常，请稍后重试。");
    } finally {
      setPending(false);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-background px-4 py-12 text-foreground">
      <div className="w-full max-w-md rounded-2xl border border-line bg-surface p-8 shadow-[0_20px_60px_rgba(49,48,48,0.08)]">
        <div className="mb-6 text-center">
          <h1 className="font-serif text-3xl font-semibold text-primary">CareerOS</h1>
          <p className="mt-2 text-sm text-muted-foreground">你的职业经历与求职工作台，数据按账号独立隔离</p>
        </div>

        <div className="mb-6 grid grid-cols-2 gap-1 rounded-lg bg-surface-low p-1">
          <button
            type="button"
            onClick={() => { setMode("login"); setError(""); }}
            className={`rounded-md py-2 text-sm font-medium transition ${mode === "login" ? "bg-surface text-foreground shadow-sm" : "text-muted-foreground"}`}
          >
            登录
          </button>
          <button
            type="button"
            onClick={() => { setMode("register"); setError(""); }}
            className={`rounded-md py-2 text-sm font-medium transition ${mode === "register" ? "bg-surface text-foreground shadow-sm" : "text-muted-foreground"}`}
          >
            注册新账号
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          {mode === "register" && (
            <label className="block">
              <span className="mb-1.5 block text-sm font-medium">昵称（可选）</span>
              <input
                type="text"
                value={name}
                onChange={(event) => setName(event.target.value)}
                autoComplete="name"
                maxLength={80}
                className="w-full rounded-lg border border-line bg-background px-3 py-2.5 text-sm outline-none focus:border-primary"
              />
            </label>
          )}
          <label className="block">
            <span className="mb-1.5 block text-sm font-medium">邮箱</span>
            <input
              type="email"
              required
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              autoComplete="email"
              className="w-full rounded-lg border border-line bg-background px-3 py-2.5 text-sm outline-none focus:border-primary"
            />
          </label>
          <label className="block">
            <span className="mb-1.5 block text-sm font-medium">密码</span>
            <input
              type="password"
              required
              minLength={mode === "register" ? 8 : 1}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              autoComplete={mode === "register" ? "new-password" : "current-password"}
              placeholder={mode === "register" ? "至少 8 位" : undefined}
              className="w-full rounded-lg border border-line bg-background px-3 py-2.5 text-sm outline-none focus:border-primary"
            />
          </label>

          {error && (
            <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={pending}
            className="w-full rounded-lg bg-primary px-4 py-2.5 text-sm font-medium text-white transition hover:bg-primary/90 disabled:opacity-60"
          >
            {pending ? "处理中…" : mode === "login" ? "登录" : "创建账号并登录"}
          </button>
        </form>

        <p className="mt-6 text-center text-xs text-muted-foreground">
          每个账号的简历、岗位、投递、面试、职业画像与对话互相隔离。
        </p>
      </div>
    </main>
  );
}
