use anchor_lang::prelude::*;

// CERTIFIQUE-SE QUE ESTE ID É O MESMO NO ANCHOR.TOML
declare_id!("9DhDJEzfQN83y8EgjeKnrvRV1vf74gyrRL3qCBHLyuet"); 

#[program]
pub mod sentinel {
    use super::*;

    pub fn file_incident(
        ctx: Context<FileIncident>, 
        amount_claimed: u64, 
        evidence_hash: [u8; 32]
    ) -> Result<()> {
        let incident = &mut ctx.accounts.incident;
        incident.victim = ctx.accounts.victim.key();
        incident.respondent = ctx.accounts.respondent.key();
        incident.arbitrator = ctx.accounts.arbitrator.key();
        incident.amount_claimed = amount_claimed;
        incident.evidence_hash = evidence_hash;
        incident.status = IncidentStatus::Open;
        incident.created_at = Clock::get()?.unix_timestamp;
        incident.bump = ctx.bumps.incident; 
        Ok(())
    }

    pub fn dispute_incident(ctx: Context<UpdateIncident>) -> Result<()> {
        let incident = &mut ctx.accounts.incident;
        require!(incident.status == IncidentStatus::Open, SentinelError::InvalidStatus);
        incident.status = IncidentStatus::Disputed;
        Ok(())
    }

    pub fn resolve_incident(ctx: Context<ResolveIncident>, verdict: bool) -> Result<()> {
        let incident = &mut ctx.accounts.incident;
        // Manual validation to save stack space in the struct
        require!(
            ctx.accounts.arbitrator.key() == incident.arbitrator, 
            SentinelError::UnauthorizedArbitrator
        );
        
        incident.status = if verdict {
            IncidentStatus::ResolvedInFavorOfVictim
        } else {
            IncidentStatus::ResolvedInFavorOfRespondent
        };
        Ok(())
    }
}

#[account]
pub struct Incident {
    pub victim: Pubkey,
    pub respondent: Pubkey,
    pub arbitrator: Pubkey,
    pub amount_claimed: u64,
    pub evidence_hash: [u8; 32],
    pub status: IncidentStatus,
    pub created_at: i64,
    pub bump: u8,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq)]
pub enum IncidentStatus {
    Open,
    Disputed,
    ResolvedInFavorOfVictim,
    ResolvedInFavorOfRespondent,
}

#[derive(Accounts)]
#[instruction(amount_claimed: u64, evidence_hash: [u8; 32])]
pub struct FileIncident<'info> {
    #[account(
        init, 
        payer = victim, 
        space = 8 + 154, 
        seeds = [b"incident", victim.key().as_ref(), &evidence_hash], 
        bump
    )]
    pub incident: Box<Account<'info, Incident>>,
    #[account(mut)]
    pub victim: Signer<'info>,
    /// CHECK: Target of the incident
    pub respondent: UncheckedAccount<'info>,
    /// CHECK: Authority that will resolve the dispute
    pub arbitrator: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct UpdateIncident<'info> {
    #[account(mut, has_one = respondent)]
    pub incident: Box<Account<'info, Incident>>,
    pub respondent: Signer<'info>,
}

#[derive(Accounts)]
pub struct ResolveIncident<'info> {
    #[account(mut)]
    pub incident: Box<Account<'info, Incident>>,
    pub arbitrator: Signer<'info>,
}

#[error_code]
pub enum SentinelError {
    #[msg("The incident is not in a valid status for this action.")]
    InvalidStatus,
    #[msg("You are not authorized to act as arbitrator for this incident.")]
    UnauthorizedArbitrator,
}