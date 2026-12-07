-- Card and wallet settlement reconciliation. Amounts in minor units; no card numbers are stored.

CREATE TABLE IF NOT EXISTS sales (
  id CHAR(36) NOT NULL PRIMARY KEY,
  merchant VARCHAR(32) NOT NULL,
  ref VARCHAR(40) NOT NULL,
  scheme ENUM('VISA', 'MASTERCARD', 'AMEX', 'WALLET') NOT NULL,
  amount BIGINT NOT NULL,
  captured_on DATE NOT NULL,
  status ENUM('OPEN', 'MATCHED', 'WRITTEN_OFF') NOT NULL DEFAULT 'OPEN',
  batch_id CHAR(36) NULL,
  rule VARCHAR(16) NULL,
  note VARCHAR(120) NULL,
  UNIQUE KEY uq_sale_ref (merchant, ref),
  KEY idx_sale_open (merchant, status, amount)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS payouts (
  id CHAR(36) NOT NULL PRIMARY KEY,
  merchant VARCHAR(32) NOT NULL,
  payout_date DATE NOT NULL,
  chargebacks BIGINT NOT NULL,
  net BIGINT NOT NULL,
  status ENUM('OPEN', 'CLOSED') NOT NULL DEFAULT 'OPEN',
  bank_amount BIGINT NULL,
  closed_by VARCHAR(64) NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS payout_lines (
  batch_id CHAR(36) NOT NULL,
  ref VARCHAR(40) NOT NULL,
  scheme ENUM('VISA', 'MASTERCARD', 'AMEX', 'WALLET') NOT NULL,
  amount BIGINT NOT NULL,
  fee BIGINT NOT NULL,
  fee_variance BIGINT NOT NULL DEFAULT 0,
  sale_id CHAR(36) NULL,
  rule VARCHAR(16) NULL,
  written_off VARCHAR(120) NULL,
  PRIMARY KEY (batch_id, ref),
  UNIQUE KEY uq_line_sale (sale_id),
  CONSTRAINT fk_line_batch FOREIGN KEY (batch_id) REFERENCES payouts (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS chargebacks (
  id CHAR(36) NOT NULL PRIMARY KEY,
  merchant VARCHAR(32) NOT NULL,
  ref VARCHAR(40) NOT NULL,
  amount BIGINT NOT NULL,
  reason VARCHAR(24) NOT NULL,
  opened_on DATE NOT NULL,
  respond_by DATE NOT NULL,
  status ENUM('OPEN', 'WON', 'LOST') NOT NULL DEFAULT 'OPEN'
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
