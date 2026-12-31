use clap::Parser;
use std::io::{self, Write};
use wrapped_engine::report;

#[derive(Parser)]
struct Cli {
    #[command(flatten)]
    options: report::Options,
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mut options = Cli::parse().options;
    options.without_copilot = true;
    options.enable_all_local();
    if options.list_clients {
        println!("{}", serde_json::to_string(&options.available_clients())?);
        return Ok(());
    }
    let scan = wrapped_engine::scan(&options)?;
    if scan.skipped != 0 {
        eprintln!("Skipped {} records without timestamps", scan.skipped);
    }
    let mut out = io::BufWriter::new(io::stdout().lock());
    serde_json::to_writer(&mut out, &scan.names)?;
    writeln!(out)?;
    for event in scan.events.ordered {
        let Some(at) = event.timestamp else { continue };
        let tokens = &event.metrics.tokens;
        // Output already includes reasoning. One-hour writes are part of cacheWrite.
        let total: u64 = ["input", "output", "cacheRead", "cacheWrite"]
            .iter()
            .filter_map(|key| tokens.get(key))
            .sum();
        // Some clients use paths as session ids. Keep only a stable key outside Rust.
        let session = wrapped_engine::events::event_id(&event.session);
        serde_json::to_writer(
            &mut out,
            &(
                event.provider,
                session,
                event.model,
                at.timestamp_millis(),
                total,
                event.metrics.cost,
            ),
        )?;
        writeln!(out)?;
    }
    out.flush()?;
    Ok(())
}
