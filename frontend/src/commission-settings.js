export function createCommissionSubmitter(api) {
  let saving = false;
  return async function submit(value) {
    if (saving) return { status: "busy" };
    if (!/^\d+(?:\.\d{1,2})?$/.test(value) || Number(value) > 100) return { status: "invalid" };
    saving = true;
    try {
      const result = await api("/settings/commission", { method: "PATCH", body: { rate: Number(value) } });
      return { status: "success", rate: result.commission_rate };
    } catch {
      return { status: "error" };
    } finally {
      saving = false;
    }
  };
}
