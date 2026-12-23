import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useOrganization } from "@/providers/organization-provider";
import { useServiceVerificationBackend } from "@/lib/sv-backend-supabase";
import { MissingScheduledVisits } from "./missing-scheduled-visits";
vi.mock("@/providers/organization-provider",()=>({useOrganization:vi.fn()}));
vi.mock("@/lib/sv-backend-supabase",()=>({useServiceVerificationBackend:vi.fn()}));
const list=vi.fn(), record=vi.fn();
const row={shiftId:"shift",clientId:"client",clientCode:"SYN-001",serviceName:"Respite",caregiverName:"Synthetic Caregiver",startsAt:"2026-10-20T16:00:00Z",endsAt:"2026-10-20T18:00:00Z",canRecord:true};
const filters={clientId:null,serviceId:null,caregiverUserId:null,dateFrom:"2026-10-01",dateTo:"2026-10-31",status:null};
function show(clientLabel?:(id:string,code:string)=>string|null){return render(<MemoryRouter><QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false}}})}><MissingScheduledVisits filters={filters} {...(clientLabel?{clientLabel}:{})}/></QueryClientProvider></MemoryRouter>);}
beforeEach(()=>{
  vi.clearAllMocks(); list.mockResolvedValue([row]); record.mockResolvedValue("visit");
  vi.mocked(useOrganization).mockReturnValue({activeOrganizationId:"org",hasPermission:()=>true} as unknown as ReturnType<typeof useOrganization>);
  vi.mocked(useServiceVerificationBackend).mockReturnValue({listMissingScheduledVisits:list,recordMissingScheduledVisit:record} as unknown as ReturnType<typeof useServiceVerificationBackend>);
});
describe("missing scheduled records",()=>{
  it("shows missing records, leaves actual punches blank and requires actual times and a reason",async()=>{
    show(); fireEvent.click(await screen.findByRole("button",{name:"Record actual times"}));
    expect(screen.getByLabelText("Actual Time In hour")).toHaveValue("");
    fireEvent.click(screen.getByRole("button",{name:"Save actual times"}));
    expect(record).not.toHaveBeenCalled();
    for(const [label,hour] of [["Actual Time In","9"],["Actual Time Out","11"]]){
      fireEvent.change(screen.getByLabelText(`${label} hour`),{target:{value:hour}});
      fireEvent.change(screen.getByLabelText(`${label} minute`),{target:{value:"0"}});
      fireEvent.click(within(screen.getByRole("radiogroup",{name:`${label} AM or PM`})).getByRole("radio",{name:"AM"}));
    }
    fireEvent.click(screen.getByRole("button",{name:"Save actual times"}));
    expect(screen.getByRole("alert")).toHaveTextContent("reason of at least 10");
    expect(record).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText(/What you verified/),{target:{value:"Verified with the family and caregiver."}});
    fireEvent.click(screen.getByRole("button",{name:"Save actual times"}));
    await waitFor(()=>expect(record).toHaveBeenCalledWith(expect.objectContaining({shiftId:"shift",timeIn:"2026-10-20T16:00:00.000Z",timeOut:"2026-10-20T18:00:00.000Z",reason:"Verified with the family and caregiver."})));
    expect(await screen.findByText(/Next: collect client confirmation/)).toBeInTheDocument();
  });
  it("shows failure as an incomplete report, never as no exceptions",async()=>{
    list.mockRejectedValue(new Error("offline")); show();
    expect(await screen.findByRole("alert")).toHaveTextContent("exception report is incomplete");
    expect(screen.queryByText(/No missing scheduled/)).not.toBeInTheDocument();
  });
  it("does not fetch or expose records without report permission",()=>{
    vi.mocked(useOrganization).mockReturnValue({activeOrganizationId:"org",hasPermission:()=>false} as unknown as ReturnType<typeof useOrganization>);
    show(); expect(list).not.toHaveBeenCalled(); expect(screen.queryByText(/Synthetic Caregiver/)).not.toBeInTheDocument();
  });
  it("allows report readers to inspect missing records without a correction action",async()=>{
    vi.mocked(useOrganization).mockReturnValue({activeOrganizationId:"org",hasPermission:(p:string)=>p==="visits.read"} as unknown as ReturnType<typeof useOrganization>);
    show(); expect(await screen.findByText(/Synthetic Caregiver/)).toBeInTheDocument();
    expect(screen.queryByRole("button",{name:"Record actual times"})).not.toBeInTheDocument();
  });
  it("R68: the client's NAME leads the row (from the directory label or the server's own clientName); a code is only secondary; a missing name is stated, not invented",async()=>{
    show((id)=>(id==="client"?"Robin Unique":null));
    const r1=await screen.findByTestId("missing-visit-row");
    expect(within(r1).getByTestId("client-cell")).toHaveTextContent("Robin Unique");
    expect(r1).not.toHaveTextContent("SYN-001");   // the code is not shown beside a name that is not shared
    cleanup();
    list.mockResolvedValue([{...row,clientName:"Server Named",duplicateName:true}]); show();
    const r2=await screen.findByTestId("missing-visit-row");
    expect(r2).toHaveTextContent("Server Named"); expect(r2).toHaveTextContent("SYN-001");   // a shared name keeps its code beside it
    cleanup();
    list.mockResolvedValue([row]); show();
    const r3=await screen.findByTestId("missing-visit-row");
    expect(r3).toHaveTextContent("Name not on file"); expect(r3).toHaveTextContent("SYN-001");
    cleanup();
    vi.mocked(useOrganization).mockReturnValue({activeOrganizationId:"org",hasPermission:(p:string)=>p!=="clients.names.read"} as unknown as ReturnType<typeof useOrganization>);
    show();
    const r4=await screen.findByTestId("missing-visit-row");
    expect(r4).toHaveTextContent("SYN-001"); expect(r4).not.toHaveTextContent("Name not on file");   // a role that never sees names keeps the code, with no false "missing" message
  });
  it("shows the date as Dec 21, 2026 and the time range in the agency's zone, never a raw timestamp",async()=>{
    show();
    const r=await screen.findByTestId("missing-visit-row");
    expect(r).toHaveTextContent(/Oct 20, 2026/); expect(r).toHaveTextContent(/9:00 AM – 11:00 AM/); expect(r.textContent).not.toMatch(/\d{4}-\d{2}-\d{2}T/);
  });
  it("the date opens the shift on the Schedule, where its own actions are", async () => {
    list.mockResolvedValue([row]);
    show();
    const link = (await screen.findAllByTestId("open-shift"))[0]!;
    expect(link.getAttribute("href")).toMatch(/^\/schedule\?shift=shift&at=/);
  });
});
