const euros = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" });

export function formatEstimateAmount(value: string) {
  const [whole, fraction = "00"] = value.split(".");
  const integer = BigInt(whole);
  return euros.formatToParts(value.startsWith("-") && !integer ? -0 : integer).map(part =>
    part.type === "fraction" ? fraction.padEnd(2, "0").slice(0, 2) : part.value,
  ).join("");
}
