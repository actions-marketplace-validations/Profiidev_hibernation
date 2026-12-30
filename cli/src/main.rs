use centaurus::error::{ErrorReportExt, Result};
use clap::Parser;

use crate::{cli::Cli, config::Config, ui::Ui};

mod api;
mod auth;
mod cli;
mod config;
mod prompt;
mod push;
mod ui;

#[tokio::main]
async fn main() -> Result<()> {
  // user facing output goes through `Ui`, the log only carries details on request
  centaurus::logging::init_logging(config::log_level());
  let tty = Ui::detect().tty;

  let cli = Cli::parse();
  let config = Config::load(cli.config.clone())
    .await
    .context("Failed to load config")?;

  let url = cli
    .url
    .clone()
    .or_else(|| config.as_ref().map(|c| c.app_url.clone()));

  if let Err(e) = cli.run(config, url, tty).await {
    eprintln!("Error: {e:?}");
    std::process::exit(1);
  }
  Ok(())
}
