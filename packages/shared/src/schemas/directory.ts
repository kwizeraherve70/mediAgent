/** What a public booking page shows: active departments and their bookable doctors. */
export interface DirectoryDoctorDto {
  id: string;
  fullName: string;
  title: string;
  departmentId: string | null;
  slotMinutes: number;
  requiresApproval: boolean;
}

export interface DirectoryDepartmentDto {
  id: string;
  name: string;
  description: string | null;
  /** Hospital-written words for what the department handles; the assistant routes with these. */
  serviceKeywords: string[];
}

export interface HospitalDirectoryDto {
  departments: DirectoryDepartmentDto[];
  doctors: DirectoryDoctorDto[];
}
