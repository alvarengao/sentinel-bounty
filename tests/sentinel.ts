import pkg from "@coral-xyz/anchor";
const { Program, AnchorProvider, Wallet, BN } = pkg;
import * as anchor from "@coral-xyz/anchor";
import { Keypair, SystemProgram, Connection, Transaction } from "@solana/web3.js";
import { expect } from "chai";
import * as crypto from "crypto";
import * as fs from "fs";

const { PublicKey: AnchorPublicKey } = anchor.web3;

describe("sentinel", () => {
  const connection = new Connection("https://api.devnet.solana.com", "confirmed");
  
  // Load local filesystem wallet
  const walletPath = "/home/codespace/.config/solana/id.json";
  const secretKey = Uint8Array.from(JSON.parse(fs.readFileSync(walletPath, "utf-8")));
  const keypair = Keypair.fromSecretKey(secretKey);
  const wallet = new Wallet(keypair);
  
  const provider = new AnchorProvider(connection, wallet, { commitment: "confirmed" });
  anchor.setProvider(provider);

  // Expanded IDL to include Dispute and Resolve logic
  const idl = {
    "version": "0.1.0",
    "name": "sentinel",
    "instructions": [
      { 
        "name": "fileIncident", 
        "accounts": [ 
          { "name": "incident", "isMut": true, "isSigner": false }, 
          { "name": "victim", "isMut": true, "isSigner": true }, 
          { "name": "respondent", "isMut": false, "isSigner": false }, 
          { "name": "arbitrator", "isMut": false, "isSigner": false }, 
          { "name": "systemProgram", "isMut": false, "isSigner": false } 
        ], 
        "args": [ 
          { "name": "amountClaimed", "type": "u64" }, 
          { "name": "evidenceHash", "type": { "array": ["u8", 32] } } 
        ] 
      },
      {
        "name": "disputeIncident",
        "accounts": [
          { "name": "incident", "isMut": true, "isSigner": false },
          { "name": "respondent", "isMut": false, "isSigner": true }
        ],
        "args": []
      },
      {
        "name": "resolveIncident",
        "accounts": [
          { "name": "incident", "isMut": true, "isSigner": false },
          { "name": "arbitrator", "isMut": false, "isSigner": true }
        ],
        "args": [{ "name": "verdict", "type": "bool" }]
      }
    ],
    "accounts": [ 
      { 
        "name": "Incident", 
        "type": { 
          "kind": "struct", 
          "fields": [ 
            { "name": "victim", "type": "publicKey" }, 
            { "name": "respondent", "type": "publicKey" }, 
            { "name": "arbitrator", "type": "publicKey" }, 
            { "name": "amountClaimed", "type": "u64" }, 
            { "name": "evidenceHash", "type": { "array": ["u8", 32] } }, 
            { "name": "status", "type": { "defined": "IncidentStatus" } }, 
            { "name": "createdAt", "type": "i64" }, 
            { "name": "bump", "type": "u8" } 
          ] 
        } 
      } 
    ],
    "types": [ 
      { 
        "name": "IncidentStatus", 
        "type": { 
          "kind": "enum", 
          "variants": [ 
            { "name": "Open" }, 
            { "name": "Disputed" }, 
            { "name": "ResolvedInFavorOfVictim" }, 
            { "name": "ResolvedInFavorOfRespondent" } 
          ] 
        } 
      } 
    ]
  };

  const programId = new AnchorPublicKey("944aEoBkDc3hE1UjrQic4gA88psCNHy6yqzQPs2t31hS");
  const program = new Program(idl as any, programId, provider);

  const victim = keypair;
  const respondent = Keypair.generate();
  const arbitrator = Keypair.generate();
  const evidenceHash = Array.from(crypto.randomBytes(32));

  it("Executes the full lifecycle: File, Dispute and Resolve", async () => {
    const [incidentPda] = AnchorPublicKey.findProgramAddressSync(
      [Buffer.from("incident"), victim.publicKey.toBuffer(), Buffer.from(evidenceHash)],
      programId
    );

    try {
      // 1. FILE INCIDENT
      const tx1 = await program.methods
        .fileIncident(new BN(1000000), evidenceHash)
        .accounts({
          incident: incidentPda,
          victim: victim.publicKey,
          respondent: respondent.publicKey,
          arbitrator: arbitrator.publicKey,
          systemProgram: SystemProgram.programId,
        })
        .rpc();
      console.log("   ✅ Incident Filed:", tx1);

      // 2. INTERNAL FUNDING (Bypassing 429 Airdrop Limit)
      console.log("   💸 Funding ephemeral accounts from victim wallet...");
      const fundingTx = new Transaction().add(
        SystemProgram.transfer({
          fromPubkey: victim.publicKey,
          toPubkey: respondent.publicKey,
          lamports: 20_000_000, // 0.02 SOL
        }),
        SystemProgram.transfer({
          fromPubkey: victim.publicKey,
          toPubkey: arbitrator.publicKey,
          lamports: 20_000_000, // 0.02 SOL
        })
      );
      await provider.sendAndConfirm(fundingTx);
      console.log("   ✅ Funding successful");

      // 3. DISPUTE INCIDENT
      const tx2 = await program.methods
        .disputeIncident()
        .accounts({
          incident: incidentPda,
          respondent: respondent.publicKey,
        })
        .signers([respondent])
        .rpc();
      console.log("   ✅ Incident Disputed:", tx2);

      // 4. RESOLVE INCIDENT (Verdict = true)
      const tx3 = await program.methods
        .resolveIncident(true)
        .accounts({
          incident: incidentPda,
          arbitrator: arbitrator.publicKey,
        })
        .signers([arbitrator])
        .rpc();
      console.log("   ✅ Incident Resolved:", tx3);
      
      // FINAL STATE VERIFICATION
      const account = await program.account.incident.fetch(incidentPda);
      expect(account.status).to.have.property("resolvedInFavorOfVictim");
      console.log("   🏁 PDA verified with final successful status!");

    } catch (err) {
      console.error("   ❌ Flow Error:", err);
      throw err;
    }
  });
});