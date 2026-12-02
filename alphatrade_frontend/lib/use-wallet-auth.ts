"use client"

import { useCallback, useState } from "react"
import { useWallet } from "@solana/wallet-adapter-react"
import { api } from "@/lib/api"

function storageKey(wallet: string) {
  return `alphatrade_session_${wallet}`
}

/**
 * Sign-In With Solana flow, as a hook: asks the connected wallet to sign a
 * one-time backend-issued challenge, exchanges the signature for a session
 * token, and caches it per-wallet in localStorage so the user isn't asked
 * to sign again on every action within the same browser session.
 */
export function useWalletAuth() {
  const { publicKey, signMessage } = useWallet()
  const [isAuthenticating, setIsAuthenticating] = useState(false)

  const ensureAuthenticated = useCallback(async (forceRefresh = false): Promise<string> => {
    if (!publicKey) throw new Error("No wallet connected")
    const wallet = publicKey.toBase58()

    // A cached token can go stale if the backend restarts (its session
    // store is in-memory, so a restart forgets every session) - forceRefresh
    // lets a caller that just got a 401 back discard the stale cache and
    // redo the sign-in instead of looping on the same dead token forever.
    if (forceRefresh && typeof window !== "undefined") {
      localStorage.removeItem(storageKey(wallet))
    }

    const cached = typeof window !== "undefined" ? localStorage.getItem(storageKey(wallet)) : null
    if (cached) return cached

    if (!signMessage) {
      throw new Error("This wallet doesn't support message signing - try Phantom or Solflare")
    }

    setIsAuthenticating(true)
    try {
      const { message } = await api.getAuthChallenge(wallet)
      const signatureBytes = await signMessage(new TextEncoder().encode(message))
      const signatureBase64 = btoa(String.fromCharCode(...signatureBytes))
      const { session_token } = await api.verifyAuth(wallet, signatureBase64)
      localStorage.setItem(storageKey(wallet), session_token)
      return session_token
    } finally {
      setIsAuthenticating(false)
    }
  }, [publicKey, signMessage])

  return { ensureAuthenticated, isAuthenticating }
}
