"use client"

import { useMemo } from "react"
import { ConnectionProvider, WalletProvider } from "@solana/wallet-adapter-react"
import { WalletModalProvider } from "@solana/wallet-adapter-react-ui"
import { clusterApiUrl } from "@solana/web3.js"
import "@solana/wallet-adapter-react-ui/styles.css"

/**
 * Real Solana wallet connection - Phantom and Solflare both implement the
 * Wallet Standard, so they're auto-detected with an empty wallets array;
 * no per-wallet adapter packages needed (those are legacy/deprecated).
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

  return (
    <ConnectionProvider endpoint={endpoint}>
      <WalletProvider wallets={[]} autoConnect>
        <WalletModalProvider>{children}</WalletModalProvider>
      </WalletProvider>
    </ConnectionProvider>
  )
}
