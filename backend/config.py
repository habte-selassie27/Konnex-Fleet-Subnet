"""Backend configuration — environment-driven (AGENTS.md §3.5)."""

from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """All backend configuration; every value overridable via environment/.env."""

    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8")

    version: str = "0.1.0"
    environment: str = "development"
    fleet_api_key: str = "dev-only-key"
    cors_origins: list[str] = ["http://localhost:3000"]
    database_url: str = "sqlite+aiosqlite:///./fleet_dev.db"
    artifact_dir: Path = Path("./data/artifacts")
    # Measured benchmark artifacts written by `make benchmark`; the dashboard
    # reads these, never invented rows (AGENTS.md Law 1).
    benchmark_results_dir: Path = Path("./experiments/results")
    # Benchmark configs the jobs API may queue (POST /jobs/benchmark).
    benchmark_configs_dir: Path = Path("./experiments/configs")
    # Miner-submitted policy artifacts (POST /policies), stored by SHA-256.
    policy_dir: Path = Path("./data/policies")
    # ARQ queue for background benchmark/evaluation jobs (backend/workers).
    redis_url: str = "redis://localhost:6379/0"
    minio_endpoint: str = ""  # empty -> local artifact store
    minio_access_key: str = "minioadmin"
    minio_secret_key: str = "minioadmin"
    minio_bucket: str = "fleet-artifacts"
    minio_secure: bool = False
    robot_count: int = 5
    task_count: int = 20
    seed: int = 42
    policy: str = "nearest"
    # Simulation mode: "headless" (deterministic in-process sim, default) or
    # "gazebo" (start the optional ROS 2 bridge scaffolding beside the Gazebo
    # container; the fleet loop remains headless until GazeboRobotAdapter is
    # wired into FleetAppState — Phase 2 follow-up, docs/simulation.md §5).
    sim_mode: str = "headless"
    ros_domain_id: int = 42
    # Konnex integration mode: "disabled" (off), "mock" (local rewards), "real" (SDK — STUB)
    konnex_provider: str = "disabled"
    konnex_endpoint: str = ""
    konnex_api_key: str = ""
    # Agentic payment layer (Arc + Circle USDC) — see docs/payments.md
    # Provider mode: "mock" (in-process USDC/Arc simulation labeled MOCK/DEMO)
    # | "real" (Circle Wallets REST + Arc JSON-RPC — real USDC on Arc testnet)
    # | "disabled" (payment API refuses to start)
    # Default is "real": no mock USDC. Requires Circle + Arc credentials.
    payment_provider: str = "real"
    payment_currency: str = "USDC"
    payment_fleet_id: str = "FLEET-017"
    payment_daily_budget_usdc: float = 500.0
    payment_max_tx_usdc: float = 250.0
    payment_wallet_id: str = "fleet-agent-wallet-001"
    payment_wallet_initial_balance_usdc: float = 1000.0
    # Real-mode settlement target on Arc (required for PAYMENT_PROVIDER=real).
    # The provider catalog addresses are deterministic placeholders, so a real
    # deployment must name the wallet that receives the USDC.
    payment_destination_address: str = ""
    # Live fleet -> payment bridge: turns real mission telemetry (low battery,
    # failed robot, task completion) into agent decisions + persisted transactions.
    payment_live_bridge: bool = True
    payment_low_battery_threshold: float = 0.20  # matches FailureDetector warning tier
    payment_bridge_interval_s: float = 2.0
    # 3D SIM missions: pay each cart TASK_REWARD_USDC per crate it stacked, once per
    # mission, only when the local validator network ACCEPTS the reported run.
    payment_sim_rewards: bool = True
    # Circle Wallets (required for PAYMENT_PROVIDER=real) — see docs/payments.md
    circle_api_key: str = ""
    circle_entity_secret: str = ""
    circle_token_id: str = ""
    circle_wallet_set_id: str = ""
    circle_wallet_config_id: str = ""
    # Arc settlement (required for PAYMENT_PROVIDER=real) — see docs/payments.md
    # Chain ids: 5042 (mainnet) / 5042002 (testnet); explorer derived if empty.
    # Default: Arc testnet.
    arc_rpc_url: str = "https://rpc.testnet.arc.io"
    arc_chain_id: str = "5042002"
    arc_contract_address: str = ""
    arc_explorer_url: str = "https://explorer.testnet.arc.io"
