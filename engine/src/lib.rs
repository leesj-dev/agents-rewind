#[allow(dead_code)]
pub mod events;
#[allow(dead_code)]
pub mod report;
mod rules;

/// Read and price local usage, then deduplicate before exporting events to Node.
pub fn scan(options: &report::Options) -> Result<events::Scan, Box<dyn std::error::Error>> {
    let runtime = tokio::runtime::Runtime::new()?;
    let report = runtime.block_on(report::scan(options))?;
    Ok(events::convert_local(report, chrono_tz::UTC))
}
