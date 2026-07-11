import { Connection, PublicKey, Transaction, Keypair } from "@solana/web3.js";

export interface LegacyProvider {
  connection: Connection;
  publicKey?: PublicKey;
  payer?: Keypair;
  signTransaction?: (transaction: Transaction) => Promise<Transaction>;
  signAllTransactions?: (transactions: Transaction[]) => Promise<Transaction[]>;
  commitment?: string;
  getBalance: (address: string | PublicKey) => Promise<bigint>;
  getTokenBalance: (address: string | PublicKey) => Promise<number>;
}
