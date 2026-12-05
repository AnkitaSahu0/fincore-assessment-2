from __future__ import annotations

from datetime import datetime
from decimal import Decimal
from enum import Enum
from typing import List, Optional

from pydantic import BaseModel, Field, field_validator


class Currency(str, Enum):
    USD = "USD"
    EUR = "EUR"
    GBP = "GBP"


class TransferChannel(str, Enum):
    INTERNAL = "INTERNAL"
    EXTERNAL_SANDBOX = "EXTERNAL_SANDBOX"
    CARD_TOPUP = "CARD_TOPUP"


class RoundingRule(str, Enum):
    HALF_EVEN = "ROUND_HALF_EVEN"
    HALF_UP = "ROUND_HALF_UP"


class FeeRequest(BaseModel):
    amount: Decimal = Field(..., gt=Decimal("0"), le=Decimal("10000000.00"))
    currency: Currency = Currency.USD
    channel: TransferChannel = TransferChannel.INTERNAL
    rounding: RoundingRule = RoundingRule.HALF_EVEN
    tier: str = Field(default="STANDARD", pattern="^(STANDARD|PREMIUM|ENTERPRISE)$")

    @field_validator("amount", mode="before")
    @classmethod
    def reject_float_input(cls, v: object) -> object:
        if isinstance(v, float):
            raise ValueError("Binary float values are prohibited for financial amounts; pass string or Decimal")
        return v


class FeeResponse(BaseModel):
    principal: str
    fee_amount: str
    net_total: str
    effective_rate_bps: int
    rounding_rule: str
    currency: Currency


class InterestRequest(BaseModel):
    principal: Decimal = Field(..., ge=Decimal("0"), le=Decimal("100000000.00"))
    annual_rate_bps: int = Field(..., ge=0, le=5000)
    days: int = Field(..., ge=1, le=3660)
    day_count_basis: int = Field(default=365, ge=360, le=366)
    compounding_periods_per_year: int = Field(default=12, ge=1, le=365)
    rounding: RoundingRule = RoundingRule.HALF_EVEN

    @field_validator("principal", mode="before")
    @classmethod
    def reject_float_principal(cls, v: object) -> object:
        if isinstance(v, float):
            raise ValueError("Binary float values are prohibited; pass string or Decimal")
        return v


class InterestResponse(BaseModel):
    principal: str
    accrued_interest: str
    ending_balance: str
    effective_apy_percent: str
    rounding_rule: str


class StatementLineInput(BaseModel):
    entry_id: str
    tx_reference: str
    tx_type: str
    entry_type: str = Field(..., pattern="^(DEBIT|CREDIT)$")
    amount: Decimal = Field(..., gt=Decimal("0"))
    description: str
    created_at: datetime

    @field_validator("amount", mode="before")
    @classmethod
    def reject_float_line(cls, v: object) -> object:
        if isinstance(v, float):
            raise ValueError("Binary float prohibited")
        return v


class StatementRequest(BaseModel):
    wallet_id: str
    account_number: str
    currency: Currency
    period_start: datetime
    period_end: datetime
    opening_balance: Decimal = Field(..., ge=Decimal("0"))
    entries: List[StatementLineInput] = Field(default_factory=list)
    annual_interest_bps: int = Field(default=175, ge=0, le=2000)

    @field_validator("opening_balance", mode="before")
    @classmethod
    def reject_float_opening(cls, v: object) -> object:
        if isinstance(v, float):
            raise ValueError("Binary float prohibited")
        return v


class StatementLineOutput(BaseModel):
    entry_id: str
    tx_reference: str
    tx_type: str
    entry_type: str
    amount: str
    running_balance: str
    description: str
    created_at: datetime


class StatementResponse(BaseModel):
    wallet_id: str
    account_number: str
    currency: Currency
    period_start: datetime
    period_end: datetime
    opening_balance: str
    total_credits: str
    total_debits: str
    net_change: str
    estimated_period_interest: str
    closing_balance: str
    entry_count: int
    simulated_notice: str
    lines: List[StatementLineOutput]


class ReconciliationItem(BaseModel):
    reference_id: str
    internal_amount: Optional[Decimal] = None
    provider_amount: Optional[Decimal] = None
    currency: Currency = Currency.USD


class ReconciliationRequest(BaseModel):
    batch_reference: str
    items: List[ReconciliationItem]


class ReconciliationResultItem(BaseModel):
    reference_id: str
    status: str
    variance: str
    internal_amount: Optional[str]
    provider_amount: Optional[str]


class ReconciliationResponse(BaseModel):
    batch_reference: str
    total_items: int
    matched_count: int
    mismatch_count: int
    missing_internal_count: int
    missing_provider_count: int
    total_abs_variance: str
    results: List[ReconciliationResultItem]


class HistoricalTx(BaseModel):
    amount: Decimal = Field(..., gt=Decimal("0"))
    created_at: datetime
    beneficiary_id: Optional[str] = None
    channel: TransferChannel = TransferChannel.INTERNAL

    @field_validator("amount", mode="before")
    @classmethod
    def reject_float_hist(cls, v: object) -> object:
        if isinstance(v, float):
            raise ValueError("Binary float prohibited")
        return v


class RiskScoreRequest(BaseModel):
    user_id: str
    proposed_amount: Decimal = Field(..., gt=Decimal("0"))
    currency: Currency = Currency.USD
    channel: TransferChannel = TransferChannel.INTERNAL
    beneficiary_id: Optional[str] = None
    recent_transactions: List[HistoricalTx] = Field(default_factory=list)
    new_beneficiaries_last_24h: int = Field(default=0, ge=0)
    failed_auth_attempts_last_1h: int = Field(default=0, ge=0)
    evaluated_at: Optional[datetime] = None

    @field_validator("proposed_amount", mode="before")
    @classmethod
    def reject_float_proposed(cls, v: object) -> object:
        if isinstance(v, float):
            raise ValueError("Binary float prohibited")
        return v


class RiskFlag(BaseModel):
    code: str
    severity: str
    weight: int
    explanation: str


class RiskScoreResponse(BaseModel):
    user_id: str
    risk_score: int
    severity: str
    recommended_action: str
    flags: List[RiskFlag]
    decision_support_disclaimer: str


class OpsReportTx(BaseModel):
    tx_id: str
    user_id: str
    amount: Decimal
    status: str
    risk_score: int = 0
    created_at: datetime


class OpsReportRequest(BaseModel):
    transactions: List[OpsReportTx] = Field(default_factory=list)
    window_label: str = "last_24h"


class OpsReportResponse(BaseModel):
    window_label: str
    total_volume: str
    settled_volume: str
    reversed_or_failed_volume: str
    tx_count: int
    high_risk_flagged_count: int
    average_ticket_size: str
    decision_support_disclaimer: str
