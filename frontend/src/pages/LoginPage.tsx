import React, { useState, useEffect } from 'react';
import {
  Ship,
  Mail,
  Lock,
  Eye,
  EyeOff,
  ArrowRight,
  AlertCircle,
  Loader2,
  X,
  AlertTriangle
} from 'lucide-react';
import axios from 'axios';
import { apiClient } from '../api/client';
import type { AuthUser } from '../types';

interface LoginPageProps {
  onLoginSuccess: (token: string, user: AuthUser, rememberMe: boolean) => void;
}

export const LoginPage: React.FC<LoginPageProps> = ({ onLoginSuccess }) => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(true);
  const [showPassword, setShowPassword] = useState(false);
  const [capsLockOn, setCapsLockOn] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [serverStatus, setServerStatus] = useState<'checking' | 'online' | 'offline'>('checking');

  useEffect(() => {
    let active = true;
    axios
      .get('/', { timeout: 3000 })
      .then(() => {
        if (active) setServerStatus('online');
      })
      .catch(() => {
        if (active) setServerStatus('offline');
      });
    return () => {
      active = false;
    };
  }, []);

  const handleKeyEvent = (e: React.KeyboardEvent<HTMLInputElement>) => {
    setCapsLockOn(e.getModifierState('CapsLock'));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!email.trim() || !password) {
      setError('Please enter both your email address and password.');
      return;
    }

    setLoading(true);
    try {
      const res = await apiClient.login(email.trim(), password, rememberMe);
      onLoginSuccess(res.access_token, res.user, rememberMe);
    } catch (err: any) {
      const detail =
        err.response?.data?.detail ||
        err.response?.data?.error ||
        err.message ||
        'Invalid email or password.';
      setError(detail);
    } finally {
      setLoading(false);
    }
  };

  const fillDemoCredentials = () => {
    setEmail('admin@a3expresscargo.com');
    setPassword('admin123');
    setError(null);
  };

  return (
    <div className="min-h-screen bg-[#061226] relative flex flex-col items-center justify-center p-4 sm:p-6 font-sans text-slate-100 overflow-hidden">
      {/* Subtle Ambient Glow */}
      <div
        className="absolute inset-0 pointer-events-none opacity-35"
        style={{
          backgroundImage:
            'radial-gradient(circle at 50% 0%, #0C66E4 0%, transparent 50%), radial-gradient(circle at 85% 90%, #172B4D 0%, transparent 45%)',
        }}
      />

      <div className="relative z-10 w-full max-w-[410px] space-y-6">
        {/* Brand Header */}
        <div className="flex items-center justify-between px-1">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#0C66E4] text-white flex items-center justify-center shadow-lg shadow-blue-950/60 ring-1 ring-white/15">
              <Ship className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-1.5">
                <span className="text-base font-black tracking-tight text-white font-mono">
                  A3 EXPRESS
                </span>
                <span className="text-[10px] font-bold bg-[#172B4D] text-[#4C9AFF] px-1.5 py-0.5 rounded border border-[#253858] font-mono">
                  CARGO
                </span>
              </div>
              <p className="text-[11px] text-slate-400">Tariff &amp; Shipment Portal</p>
            </div>
          </div>

          {/* Live API Status Pill */}
          <span
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium border ${
              serverStatus === 'online'
                ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/25'
                : serverStatus === 'offline'
                ? 'bg-red-500/10 text-red-300 border-red-500/25'
                : 'bg-slate-800/70 text-slate-400 border-slate-700'
            }`}
            title="Backend API connection status"
          >
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                serverStatus === 'online'
                  ? 'bg-emerald-400'
                  : serverStatus === 'offline'
                  ? 'bg-red-400'
                  : 'bg-slate-400 animate-pulse'
              }`}
            />
            {serverStatus === 'online'
              ? 'Online'
              : serverStatus === 'offline'
              ? 'Offline'
              : 'Checking'}
          </span>
        </div>

        {/* Dark Glassmorphic Card */}
        <div className="bg-[#0D1E3A]/95 backdrop-blur-xl rounded-2xl border border-[#1F355D] shadow-2xl shadow-black/50 p-6 sm:p-8">
          <div className="mb-6">
            <h1 className="text-xl font-bold text-white tracking-tight">Welcome back</h1>
            <p className="text-xs text-slate-400 mt-1">
              Sign in with your operations account to continue.
            </p>
          </div>

          {error && (
            <div className="mb-5 flex items-start justify-between gap-2 bg-red-500/10 border border-red-500/30 text-red-200 rounded-xl px-3.5 py-2.5 text-xs">
              <div className="flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-400" />
                <span>{error}</span>
              </div>
              <button
                type="button"
                onClick={() => setError(null)}
                className="text-red-300/70 hover:text-red-200 cursor-pointer"
                aria-label="Dismiss error"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            {/* Email */}
            <div>
              <label htmlFor="login-email" className="block text-xs font-semibold text-slate-300 mb-1.5">
                Email address
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="login-email"
                  type="email"
                  autoComplete="email"
                  autoFocus
                  placeholder="admin@a3expresscargo.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full pl-10 pr-9 py-2.5 bg-[#08162E] border border-[#253D6B] rounded-xl text-sm text-white placeholder-slate-500 focus:outline-hidden focus:border-[#4C9AFF] focus:ring-2 focus:ring-[#4C9AFF]/20 transition-all"
                  required
                />
                {email && (
                  <button
                    type="button"
                    onClick={() => setEmail('')}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200 p-0.5 cursor-pointer"
                    aria-label="Clear email"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>

            {/* Password */}
            <div>
              <label htmlFor="login-password" className="block text-xs font-semibold text-slate-300 mb-1.5">
                Password
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="login-password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  placeholder="Enter password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  onKeyUp={handleKeyEvent}
                  onKeyDown={handleKeyEvent}
                  className="w-full pl-10 pr-10 py-2.5 bg-[#08162E] border border-[#253D6B] rounded-xl text-sm text-white placeholder-slate-500 focus:outline-hidden focus:border-[#4C9AFF] focus:ring-2 focus:ring-[#4C9AFF]/20 transition-all"
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200 p-1 cursor-pointer"
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
              {capsLockOn && (
                <p className="mt-1.5 flex items-center gap-1 text-[11px] text-amber-400 font-medium">
                  <AlertTriangle className="w-3.5 h-3.5" />
                  <span>Caps Lock is on</span>
                </p>
              )}
            </div>

            {/* Remember Me + Quick Demo */}
            <div className="flex items-center justify-between pt-1">
              <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={rememberMe}
                  onChange={(e) => setRememberMe(e.target.checked)}
                  className="w-3.5 h-3.5 rounded border-[#253D6B] bg-[#08162E] text-[#0C66E4] focus:ring-[#4C9AFF]"
                />
                <span>Keep me signed in</span>
              </label>

              <button
                type="button"
                onClick={fillDemoCredentials}
                className="text-xs font-semibold text-[#4C9AFF] hover:text-white transition-colors cursor-pointer"
              >
                Use demo account
              </button>
            </div>

            {/* Submit Button */}
            <button
              type="submit"
              disabled={loading || serverStatus === 'offline'}
              className="w-full mt-2 bg-[#0C66E4] hover:bg-[#1D7AFC] text-white font-semibold text-sm py-2.5 px-4 rounded-xl shadow-lg shadow-blue-950/50 transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed active:scale-[0.99]"
            >
              {loading ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Signing in...</span>
                </>
              ) : (
                <>
                  <span>Sign In</span>
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>
          </form>
        </div>

        {/* Footer */}
        <p className="text-center text-[11px] text-slate-500">
          India &bull; Sri Lanka Trade Corridor &bull; A3 Express Cargo
        </p>
      </div>
    </div>
  );
};

