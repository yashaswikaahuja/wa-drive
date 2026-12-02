/**
 * field-aliases — FIELD_ALIASES dict + server merge
 */
import type { AliasMap, ServerFieldMapping } from '@cc/mapper-core/types';

export const FIELD_ALIASES: AliasMap = {
  name:           ['candidate_name', 'candidates_name', 'applicant_name', 'applicants_name', 'student_name', 'full_name', 'fullname', 'naam', 'name', 'applicant_name_english', 'name_english', 'name_in_english', 'txt_candidate_name', 'txt_name', 'txtcandidatename', 'txtname', 'pratyashi_ka_naam', 'your_name', 'enter_name'],
  first_name:     ['first_name', 'firstname', 'fname', 'given_name', 'givenname', 'txt_firstname', 'txt_first_name'],
  middle_name:    ['middle_name', 'middlename', 'mname', 'txt_middlename', 'txt_middle_name'],
  last_name:      ['last_name', 'lastname', 'lname', 'surname', 'family_name', 'familyname', 'txt_lastname', 'txt_last_name', 'txt_surname'],
  dob:            ['dob', 'date_of_birth', 'dateofbirth', 'birth_date', 'janm_tithi', 'janm', 'birthdate', 'date_of_birth_dd_mm_yyyy', 'janm_tithi_', 'txt_dob', 'txtdob', 'txt_date_of_birth'],
  father_name:    ['father_name', 'fathername', 'fathers_name', 'father_s_name', 'pita_ka_naam', 'pita_naam', 'father', 'father_husband_name', 'pita_pati_ka_naam', 'txt_father', 'txtfather', 'txt_father_name', 'fathers_name_and_verify', 'pitaji_ka_naam'],
  mother_name:    ['mother_name', 'mothername', 'mothers_name', 'mother_s_name', 'mata_ka_naam', 'mata_naam', 'mother', 'txt_mother', 'txtmother', 'txt_mother_name', 'mothers_name_and_verify', 'mata_ka_naam'],
  address:        ['address', 'adress', 'permanent_address', 'correspondence_address', 'residential_address', 'pata', 'niwas', 'full_address', 'addr', 'txt_adress', 'txt_address'],
  mobile:         ['mobile_no', 'mobile_number', 'phone_no', 'contact_no', 'mo_no', 'sampark', 'mobile', 'phone', 'mobile_no_', 'sampark_no', 'txt_mobile', 'txtmobile', 'txt_mobile_no', 'mobile_no_mobile_sankhya', 'registered_mobile'],
  phone:          ['mobile_no', 'mobile_number', 'phone_no', 'contact_no', 'mo_no', 'sampark', 'mobile', 'phone', 'phone_number', 'mobile_no_', 'sampark_no', 'txt_mobile', 'txtmobile', 'txt_mobile_no', 'mobile_no_mobile_sankhya', 'registered_mobile', 'enter_your_mobile_number', 'enter_mobile_number'],
  email:          ['email_address', 'email_id', 'emailid', 'email_add', 'email', 'email-id', 'txt_email', 'txtemail', 'txt_email_id', 'email_id_e_mail_a_i_di', 'registered_email', 'enter_your_email_id', 'enter_email_id'],
  email_id:       ['email_address', 'email_id', 'emailid', 'email_add', 'email', 'email-id', 'txt_email', 'txtemail', 'txt_email_id', 'email_id_e_mail_a_i_di', 'registered_email', 'enter_your_email_id', 'enter_email_id', 'confirm_your_email_id'],
  aadhaar_number: ['aadhaar', 'aadhar', 'uid', 'aadhaar_no', 'aadhar_no', 'identity_card_no', 'enter_identity', 'aadhaar_number_', 'aadhar_card', 'txt_aadhaar', 'txtaadhaar', 'txt_aadhar', 'aadhaar_card_no', 'aadhar_number', 'uid_no', 'aadhar_sankhya', 'aadhaar_sankhya'],
  pan_number:     ['pan_no', 'pan_number', 'pancard', 'pan_card'],
  epic_number:    ['epic_no', 'voter_id', 'epic_number'],
  category:       ['category', 'caste_category', 'varg', 'txt_category', 'ddl_category', 'ddlcategory', 'social_category', 'reservation_category', 'caste'],
  gender:         ['gender', 'sex', 'ling', 'txt_gender', 'ddl_gender', 'rbl_gender', 'male_female_third_gender', 'male_female', 'पुरुष', 'स्त्री', 'तृतीय'],
  pincode:        ['pincode', 'pin_code', 'postal_code', 'zip_code', 'pin', 'zip', 'pincode_pin_code'],
  state:          ['state_name', 'state_of', 'rajya', 'state', 'home_state', 'permanent_state', 'state_of_residence'],
  district:       ['district_name', 'jila', 'district', 'home_district', 'permanent_district'],
  nationality:    ['nationality', 'rashtriyata', 'citizenship', 'citizen'],
  marital_status: ['marital_status', 'marital', 'vivah', 'married', 'marriage_status', 'ddl_marital'],
  religion:       ['religion', 'dharm', 'dharma', 'ddl_religion', 'txt_religion'],
  domicile_state:      ['domicile', 'domicile_state', 'home_state', 'state_of_domicile'],
  qualification_status:['essential_qualification','have_qualification','possess_qualification','affirmation','qualified'],
  year_of_passing:     ['year_of_passing','passing_year','year_pass','year_graduation'],
  grade:               ['grade','division','class_obtained','cgpa','gpa'],
  highest_education_qualification: ['highest_education','highest_qualification','highest_level_of_education','highest_level_of_educational'],
  degree_name:         ['degree_name','degree','qualification_name','course_name','programme'],
  university_name:     ['university_name','university','institution_name','college_name','college'],
  roll_number:         ['roll_number','roll_no','rollno','rollnumber','roll'],
  board_10th:          ['10th_class','matriculation','class_10','sslc_board','class_x','tenth_class','board_10th','board_10','10th_education','matric_board','matriculation_board'],
  board_12th:          ['12th_class','intermediate','class_12','class_xii','twelfth_class','board_12th','board_12','12th_education','plus_two','plustwo','hsc_board','intermediate_board','inter_board'],
  board_name:          ['education_board','exam_board','university_board'],
  passing_year_10th:   ['10th_passing_year','matriculation_year_of_passing','matric_year','class_10_year','tenth_year_of_passing','sslc_year','year_of_passing_10th','passing_year_10th'],
  passing_year_12th:   ['12th_passing_year','intermediate_year_of_passing','inter_year','class_12_year','twelfth_year_of_passing','hsc_year','year_of_passing_12th','passing_year_12th','plus_two_year'],
  marks_10th:          ['10th_marks','10th_percentage','matriculation_marks','matric_percentage','class_10_marks','tenth_marks','sslc_marks','marks_10th'],
  marks_12th:          ['12th_marks','12th_percentage','intermediate_marks','inter_percentage','class_12_marks','twelfth_marks','hsc_marks','marks_12th','plus_two_marks'],
  school_name:         ['school_name','school','last_school_attended','name_of_school','institute_name','last_institution'],
  registration_number: ['registration_number','reg_number','reg_no','registration_no','enrollment_number','enrolment_number'],
  village:        ['village', 'village_name', 'gram', 'gaon', 'txt_village', 'ddl_village'],
  post_office:    ['post_office', 'post', 'txt_post', 'post_name', 'dakghar', 'डाकघर'],
  police_station: ['police_station', 'thana', 'ps', 'txt_ps', 'ddl_ps', 'थाना'],
  sub_division:   ['sub_division', 'subdivision', 'sub_div', 'anumandal', 'txt_subdiv', 'ddl_subdiv', 'sub-division', 'अनुमंडल'],
  // LGD sub-district: tehsil, taluk, or in Bihar the anchal (circle), e.g. Muhra. Listed before block so it
  // wins a tehsil/anchal field; block keeps tehsil/taluka as the fallback for profiles without one.
  // A field the extractor calls 'circle' is the office to apply to and is never filled from here.
  sub_district:   ['sub_district', 'subdistrict', 'sub-district', 'tehsil', 'tahsil', 'taluka', 'taluk', 'anchal', 'txt_tehsil', 'ddl_tehsil', 'तहसील', 'अंचल'],
  block:          ['block', 'block_name', 'taluka', 'tehsil', 'prakhnd', 'txt_block', 'ddl_block', 'प्रखंड'],
  panchayat:      ['panchayat', 'gram_panchayat', 'panchayat_name', 'ग्राम_पंचायत', 'पंचायत'],
  ward:           ['ward', 'ward_no', 'ward_number', 'ward_no', 'वार्ड'],
  purpose:        ['purpose', 'purpose_of', 'uddeshya', 'उद्देश्य'],
  residence_type: ['residence_type', 'type_of_residence', 'sthayi', 'permanent_residence', 'स्थायी', 'अस्थायी'],
  local_body_type:['local_body_type', 'local_body', 'gram_panchayat_nagar', 'municipal_body'],
  supporting_document_type: ['supporting_document_type', 'supporting_document', 'document_type', 'id_proof'],
  husband_name:   ['husband_name', 'husband', 'pati_ka_naam', 'पति_का_नाम', 'name_of_husband'],
  photo:          ['photo', 'photograph', 'passport_photo', 'applicant_photo'],
  house_no:       ['house_no', 'house_number', 'house', 'flat_no', 'door_no', 'txt_house'],
  street:         ['street', 'street_name', 'road', 'lane', 'txt_street'],
  // Travel / journey (#312) — do not confuse with police_station
  departure:      ['departure', 'depart', 'from', 'from_city', 'source', 'origin', 'boarding', 'leaving_from', 'start_city'],
  arrival:        ['arrival', 'arrive', 'to', 'to_city', 'destination', 'going_to', 'end_city'],
  from_station:   ['from_station', 'source_station', 'boarding_station', 'origin_station', 'from_stn'],
  to_station:     ['to_station', 'destination_station', 'arrival_station', 'to_stn'],
  journey_date:   ['journey_date', 'travel_date', 'departure_date', 'date_of_journey', 'doj', 'onward_date', 'going_date'],
  return_date:    ['return_date', 'return_journey_date', 'coming_date'],
  travel_class:   ['travel_class', 'class', 'coach_class', 'reservation_class'],
  quota:          ['quota', 'reservation_quota'],
  passenger_count:['passenger_count', 'passengers', 'no_of_passengers', 'travellers', 'adults'],
};

/** Returns FIELD_ALIASES merged with server-synced mappings. */
export function getFieldAliases(serverMappings?: ServerFieldMapping[] | null): AliasMap {
  const merged: AliasMap = Object.assign({}, FIELD_ALIASES);
  const server =
    serverMappings ||
    (typeof window !== 'undefined' && window._ccServerFieldMappings) ||
    null;
  if (server && Array.isArray(server)) {
    for (let i = 0; i < server.length; i++) {
      const m = server[i];
      if (!m.semantic_key || !m.match_patterns) continue;
      if (!merged[m.semantic_key]) {
        merged[m.semantic_key] = m.match_patterns.slice();
      } else {
        const existing = new Set(merged[m.semantic_key]);
        for (let j = 0; j < m.match_patterns.length; j++) {
          if (!existing.has(m.match_patterns[j])) merged[m.semantic_key].push(m.match_patterns[j]);
        }
      }
    }
  }
  return merged;
}

export const CcFieldAliases = {
  getFieldAliases,
  FIELD_ALIASES,
};
