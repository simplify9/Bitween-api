import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Schedule } from "../../../api";
import { ScheduleEditor } from "../ScheduleEditor";

const machine = process.env.TZ;
beforeEach(() => void (process.env.TZ = "Asia/Amman"));
afterEach(() => {
  if (machine === undefined) delete process.env.TZ;
  else process.env.TZ = machine;
});

const open = async (schedules: Schedule[], button: string) => {
  const onChange = vi.fn<(s: Schedule[]) => void>();
  const user = userEvent.setup();
  render(<ScheduleEditor schedules={schedules} onChange={onChange} disabled={false} />);
  await user.click(screen.getByRole("button", { name: button }));
  return { onChange, user };
};

describe("the schedule editor, three hours ahead of UTC", () => {
  it("shows and takes the viewer's time, and hands back UTC", async () => {
    const kept: Schedule = { recurrence: "Weekly", days: 0, hours: 23, minutes: 30, backwards: false };
    const { onChange, user } = await open([kept], "Edit schedule 1");

    // Sunday 23:30 UTC, on the viewer's clock.
    expect(screen.getByLabelText("On")).toHaveDisplayValue("Monday");
    expect(screen.getByLabelText("At (your time)")).toHaveValue("02:30");

    fireEvent.change(screen.getByLabelText("At (your time)"), { target: { value: "09:15" } });
    expect(screen.getByText(/Kept as Weekly on Monday at 06:15 UTC/)).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Update schedule" }));
    expect(onChange).toHaveBeenCalledWith([{ ...kept, days: 1, hours: 6, minutes: 15 }]);
  });

  it("gives an hourly schedule no hour, which the server refuses", async () => {
    const { onChange, user } = await open([], "Add schedule");
    await user.selectOptions(screen.getByLabelText("Runs"), "Every hour");
    fireEvent.change(screen.getByLabelText("At minute"), { target: { value: "10" } });
    await user.click(screen.getAllByRole("button", { name: "Add schedule" }).at(-1)!);
    expect(onChange).toHaveBeenCalledWith([{ recurrence: "Hourly", days: 0, hours: 0, minutes: 10, backwards: false }]);
  });

  it("changes nothing when a schedule is opened and saved as it was", async () => {
    const kept: Schedule = { recurrence: "Monthly", days: 27, hours: 23, minutes: 0, backwards: false };
    const { onChange, user } = await open([kept], "Edit schedule 1");
    expect(screen.getByLabelText("On day")).toHaveDisplayValue("28");
    await user.click(screen.getByRole("button", { name: "Update schedule" }));
    expect(onChange).toHaveBeenCalledWith([kept]);
  });

  it("doesn't offer or mention counting from the end, which runs no different, and keeps it where it is set", async () => {
    const kept: Schedule = { recurrence: "Daily", days: 0, hours: 2, minutes: 0, backwards: true };
    const { onChange, user } = await open([kept], "Edit schedule 1");
    expect(screen.queryByText(/from the end/i)).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Update schedule" }));
    expect(onChange).toHaveBeenCalledWith([kept]);
  });

  it("won't take a day of the month that isn't in every month in UTC", async () => {
    const { user } = await open([], "Add schedule");
    await user.selectOptions(screen.getByLabelText("Runs"), "Every month");
    expect(screen.getByLabelText("On day")).toHaveDisplayValue("1");
    // 1:00 AM on the 1st is still the month before in UTC, on its 28th to 31st.
    fireEvent.change(screen.getByLabelText("At (your time)"), { target: { value: "01:00" } });
    expect(screen.getByText("At this time, pick a day from 2 to 28.")).toBeVisible();
    expect(screen.queryByText(/Kept as/)).not.toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Add schedule" }).at(-1)).toBeDisabled();
    await user.selectOptions(screen.getByLabelText("On day"), "28");
    expect(screen.getAllByRole("button", { name: "Add schedule" }).at(-1)).toBeEnabled();
  });
});
