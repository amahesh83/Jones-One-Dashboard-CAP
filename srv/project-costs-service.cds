// The project cost and margin report, a draft (docs/measures/project-costs.md). Actions, so that nothing a person asks
// for stays in the address. An action gets none of the checks the measure services share on READ: the handler makes
// each one itself. A project belongs to one company, and a person sees only the companies they hold.
@path    : 'project-costs'
@requires: 'DASH_Viewer'
@impl    : './project-costs-service.ts'
service ProjectCostsService {
  // EUR, exact decimal text with two places. Margin is revenue less actual cost; its percentage is empty when revenue
  // is zero or less. Commitment is the fiscal year's only and is in no margin.
  type Figures {
    revenue             : String;  // to the end of the fiscal year, as the three below
    cost                : String;
    margin              : String;
    margin_percent      : String;
    revenue_year        : String;  // of the fiscal year, as the three below
    cost_year           : String;
    margin_year         : String;
    margin_percent_year : String;
    requisition_year    : String;
    purchase_order_year : String;
    commitment_year     : String;  // requisitions and purchase orders
  }
  type ProjectRow : Figures {
    company_code   : String(4);
    project        : String(8);   // asks for the project
    project_number : String(30);
    project_name   : String(40);
  }
  // Of every project of one company, whatever the search and the page. There is no total across companies.
  type CompanyTotal : Figures {
    company_code : String(4);
    projects     : Integer;
  }
  type Projects {
    state          : String(8);    // READY
    version        : Integer;
    published_at   : Timestamp;
    fiscal_year    : String(4);
    groups_state   : String(16);   // READY, NOT_SET, NOT_FOUND or AMBIGUOUS
    companies      : many String(4);
    totals         : many CompanyTotal;
    total_projects : Integer;      // that the search finds
    rows           : many ProjectRow;
    next_marker    : String;       // empty on the last page
  }
  type WbsRow : Figures {
    wbs        : String(8);
    wbs_number : String(24);
    wbs_name   : String(40);
  }
  type ElementRow : Figures {
    cost_element : String(24);
    name         : String(40);
  }
  type GroupRow : Figures {
    group_code : String(34);      // empty: in no group; SEVERAL: in more than one, counted once, here
    group_name : String(255);
    elements   : many ElementRow;
  }
  type Project {
    state            : String(8); // READY, or WAITING when the stored lines and totals disagree
    version          : Integer;
    published_at     : Timestamp;
    fiscal_year      : String(4);
    groups_state     : String(16);
    company_code     : String(4);
    project          : String(8);
    project_number   : String(30);
    project_name     : String(40);
    total            : Figures;       // of the whole project
    wbs              : many WbsRow;
    cost_groups      : many GroupRow; // actual cost and commitment, of the chosen element or the whole project
    revenue_elements : many ElementRow;
  }

  // What a person types has no length here: the handler checks it, so that no refusal repeats it.
  action projects(companies : String, expected_version : Integer, search : String, order_by : String, top : Integer,
    marker : String) returns Projects;
  action project(company : String, project : String, wbs : String, expected_version : Integer) returns Project;
}
