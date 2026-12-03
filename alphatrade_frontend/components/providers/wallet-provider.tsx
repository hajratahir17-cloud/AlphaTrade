"use client"

import { useMemo } from "react"
import { ConnectionProvider, WalletProvider } from "@solana/wallet-adapter-react"
import { WalletModalProvider } from "@solana/wallet-adapter-react-ui"
import { PhantomWalletAdapter } from "@solana/wallet-adapter-phantom"
import { SolflareWalletAdapter } from "@solana/wallet-adapter-solflare"
import { clusterApiUrl } from "@solana/web3.js"
import "@solana/wallet-adapter-react-ui/styles.css"

/**
 * Real Solana wallet connection. Phantom and Solflare both implement the
 * Wallet Standard in theory, so an empty wallets array (pure auto-detection)
 * works for Phantom in practice - but some real Solflare extension builds
 * have incomplete/inconsistent Wallet Standard registration, which showed
 * up as: the modal reports a public key, but the rest of the app's
 * useWallet() never sees `connected` become true. Explicit adapters below
 * are the standard, reliable fix for that class of issue - they don't
 * replace Wallet Standard auto-detection, they just guarantee these two
 * specific wallets always work even if a given browser's auto-detection
 * doesn't fully register them.
 *
 * devnet: the AlphaTrade on-chain program (trade records, subscription
 * payments) is deployed on devnet only, using fake/test SOL - this must
 * stay devnet, not mainnet-beta, or every transaction will fail with
 * "program not found".
 *
 * RPC endpoint: prefers NEXT_PUBLIC_SOLANA_RPC_URL (a dedicated devnet RPC
 * from a provider like Helius/QuickNode/Alchemy) when set, falling back to
 * Solana's public devnet endpoint otherwise. The public endpoint is
 * heavily rate-limited and known to intermittently throw generic
 * "WalletSendTransactionError: Unexpected error" failures under any real
 * usage - confirmed from this project's own browser console logs - so a
 * dedicated endpoint is the real fix for that class of failure, not
 * anything in the transaction-building code itself.
 */
export function SolanaWalletProvider({ children }: { children: React.ReactNode }) {
  const endpoint = useMemo(
    () => process.env.NEXT_PUBLIC_SOLANA_RPC_URL || clusterApiUrl("devnet"),
    []
  )
  const wallets = useMemo(() => [new PhantomWalletAdapter(), new SolflareWalletAdapter()], [])

  return (
    <ConnectionProvider endpoint={endpoint}>
      <WalletProvider wallets={wallets} autoConnect>
        <WalletModalProvider>{children}</WalletModalProvider>
      </WalletProvider>
    </ConnectionProvider>
  )
}
