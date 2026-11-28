#!/usr/bin/env python3
"""
US Constitution & Early Republic Wikipedia Corpus Generator
Generates full, in-depth, wordy Wikipedia articles and chunks for:
1. Constitution of the United States (12 chunks)
2. Federalist Papers (10 chunks)
3. Articles of Confederation (7 chunks)
4. Declaration of Independence (7 chunks)
5. Constitutional Convention (United States) (8 chunks)
6. Bill of Rights (United States) (8 chunks)
7. Alexander Hamilton (6 chunks)

Computes 256-dimensional Matryoshka-normalized embedding vectors matching
`alexandria_lib::retrieval::rerank::generate_query_embedding`.
"""

import json
import math
import os
import sys

DIM = 256

def compute_embedding(text: str) -> list:
    vec = [0.0] * DIM
    words = text.lower().split()
    if not words:
        return vec
    for w_idx, word in enumerate(words):
        weight = 1.0 / (1.0 + w_idx * 0.1)
        b_bytes = word.encode('utf-8')
        for i, b in enumerate(b_bytes):
            dim1 = (b * 31 + i * 17) % DIM
            dim2 = (b * 59 + i * 23) % DIM
            vec[dim1] += (b / 255.0) * weight
            vec[dim2] += ((b - 128.0) / 128.0) * weight
    norm = math.sqrt(sum(x * x for x in vec))
    if norm > 0.0:
        vec = [x / norm for x in vec]
    return vec


CONSTITUTION_CHUNKS = [
    # --- CONSTITUTION OF THE UNITED STATES (article_id: 101) ---
    {
        "article_id": 101,
        "article_title": "Constitution of the United States",
        "section_path": "Preamble & Foundational Principles",
        "text": "The Constitution of the United States is the supreme law of the United States of America. It superseded the Articles of Confederation, the nation's first constitution, in 1789. Originally comprising seven articles, it delineates the national frame of government. Its first three articles embody the doctrine of the separation of powers, whereby the federal government is divided into three branches: the legislative, consisting of the bicameral Congress (Article I); the executive, consisting of the president and subordinate officers (Article II); and the judicial, consisting of the Supreme Court and other federal courts (Article III). The famous Preamble proclaims: 'We the People of the United States, in Order to form a more perfect Union, establish Justice, insure domestic Tranquility, provide for the common defence, promote the general Welfare, and secure the Blessings of Liberty to ourselves and our Posterity, do ordain and establish this Constitution for the United States of America.' This introductory passage establishes popular sovereignty as the bedrock of constitutional authority, establishing that legitimate governmental power emanates from the consent of the governed rather than a monarchical decree or sovereign state pact."
    },
    {
        "article_id": 101,
        "article_title": "Constitution of the United States",
        "section_path": "Article I > Legislative Framework & Bicameralism",
        "text": "Article One of the United States Constitution establishes the legislative branch of the federal government, the United States Congress. Under Article One, Congress is a bicameral legislature consisting of the House of Representatives and the Senate. The House of Representatives was designed to be directly responsive to the electorate, with members apportioned among the states according to population and elected every two years by the people. Representatives must be at least twenty-five years old, citizens of the United States for seven years, and inhabitants of the state they represent. In contrast, the Senate was structured to provide institutional stability and represent state equality, granting each state exactly two senators regardless of population. Originally chosen by state legislatures until the ratification of the Seventeenth Amendment in 1913, senators serve staggered six-year terms, with one-third of the body up for election every two years. Senators must be at least thirty years old, citizens for nine years, and inhabitants of their state. The Vice President serves as President of the Senate, possessing no vote unless the chamber is equally divided."
    },
    {
        "article_id": 101,
        "article_title": "Constitution of the United States",
        "section_path": "Article I Section 8 > Enumerated Powers & Commerce Clause",
        "text": "Article One, Section Eight enumerates the specific legislative powers granted to Congress, forming the constitutional basis for federal governance. Among these eighteen express grants of authority are the powers to lay and collect taxes, duties, imposts, and excises to pay debts and provide for common defense; to borrow money on the credit of the United States; to establish uniform rules of naturalization and laws on bankruptcies; to coin money and regulate its value; to fix the standard of weights and measures; to establish post offices and post roads; to promote the progress of science and useful arts by securing exclusive patent and copyright privileges; to constitute tribunals inferior to the Supreme Court; and to declare war, grant letters of marque, and raise and support armies and a navy. Central to modern federal regulatory jurisprudence is the Commerce Clause, which authorizes Congress 'To regulate Commerce with foreign Nations, and among the several States, and with the Indian Tribes.' Broadly construed through landmark Supreme Court rulings such as Gibbons v. Ogden (1824) and Wickard v. Filburn (1942), the Commerce Clause has served as the legal anchor for federal economic regulation, labor laws, antitrust statutes, and civil rights legislation across the nineteenth and twentieth centuries."
    },
    {
        "article_id": 101,
        "article_title": "Constitution of the United States",
        "section_path": "Article I > Necessary and Proper Clause & Congressional Limitations",
        "text": "Closing the enumeration of powers in Article One, Section Eight, Clause Eighteen is the Necessary and Proper Clause, frequently denominated the 'Elastic Clause'. It empowers Congress 'To make all Laws which shall be necessary and proper for carrying into Execution the foregoing Powers, and all other Powers vested by this Constitution in the Government of the United States, or in any Department or Officer thereof.' In McCulloch v. Maryland (1819), Chief Justice John Marshall famously affirmed that this clause grants Congress implied powers beyond its express textual enumerations, holding: 'Let the end be legitimate, let it be within the scope of the constitution, and all means which are appropriate, which are plainly adapted to that end, which are not prohibited, but consist with the letter and spirit of the constitution, are constitutional.' Conversely, Section Nine circumscribes federal power by prohibiting suspensions of the writ of habeas corpus except during rebellion or invasion, banning bills of attainder and ex post facto laws, prohibiting direct taxes unless apportioned, banning export taxes, and prohibiting titles of nobility. Section Ten similarly restrains state governments from entering treaties, coining money, or passing laws impairing contracts."
    },
    {
        "article_id": 101,
        "article_title": "Constitution of the United States",
        "section_path": "Article II > Executive Power & The Electoral College",
        "text": "Article Two vests executive power in the President of the United States, who serves a four-year term alongside the Vice President. The framers fiercely debated whether the executive should be a single magistrate or an executive council, ultimately choosing a unitary executive to ensure energetic and decisive leadership in foreign policy and domestic execution of law. Qualifications mandate that the president must be a natural-born citizen, at least thirty-five years of age, and a resident within the United States for fourteen years. The president is chosen through the Electoral College, an indirect election mechanism designed as a compromise between congressional election and direct popular vote. Each state appoints a number of electors equal to the whole number of senators and representatives to which the state is entitled in Congress. Electors cast ballots for president and vice president, which are transmitted to the president of the Senate and counted in a joint session of Congress. If no candidate secures a majority of the electoral votes, the Twelfth Amendment directs that the House of Representatives immediately elect the president, with each state delegation possessing a single vote."
    },
    {
        "article_id": 101,
        "article_title": "Constitution of the United States",
        "section_path": "Article II > Commander-in-Chief, Treaty Powers, and the Executive Veto",
        "text": "The president's constitutional responsibilities and prerogatives are defined in Article Two, Sections Two and Three. The president serves as Commander in Chief of the Army and Navy of the United States, and of the militia of the several states when called into actual service. The president holds the power to grant reprieves and pardons for offenses against the United States, except in cases of impeachment. In foreign affairs, the president has the power, by and with the advice and consent of the Senate, to make treaties, provided two-thirds of the senators present concur. The president nominates, and with the advice and consent of the Senate, appoints ambassadors, other public ministers and consuls, judges of the Supreme Court, and all other officers of the United States whose appointments are not otherwise provided for. Under the Take Care Clause, the president 'shall take Care that the Laws be faithfully executed'. Additionally, Article One, Section Seven grants the president the executive veto over legislation passed by Congress; a veto can only be overridden by a two-thirds vote in both the House of Representatives and the Senate. The president and all civil officers may be removed from office on impeachment for, and conviction of, treason, bribery, or other high crimes and misdemeanors."
    },
    {
        "article_id": 101,
        "article_title": "Constitution of the United States",
        "section_path": "Article III > Judicial Branch, Supreme Court, and Judicial Independence",
        "text": "Article Three establishes the judicial branch of the federal government, vesting the judicial power of the United States in 'one supreme Court, and in such inferior Courts as the Congress may from time to time ordain and establish.' To safeguard judicial independence from political pressures of the legislative and executive branches, judges of both the supreme and inferior courts hold their offices 'during good Behaviour', conferring life tenure subject only to impeachment. Furthermore, their compensation cannot be diminished during their continuance in office. Federal judicial power extends to all cases arising under the Constitution, the laws of the United States, and treaties made under their authority; to all cases affecting ambassadors, public ministers, and consuls; to cases of admiralty and maritime jurisdiction; and to controversies to which the United States is a party or between two or more states. The Supreme Court possesses original jurisdiction in cases affecting ambassadors and public ministers and those in which a state is a party; in all other cases, it exercises appellate jurisdiction with such exceptions and regulations as Congress makes."
    },
    {
        "article_id": 101,
        "article_title": "Constitution of the United States",
        "section_path": "Article III > Constitutional Definition of Treason & Appellate Jurisdiction",
        "text": "Reflecting the framers' deep suspicion of British crown abuses where political opposition was routinely prosecuted as treason, Article Three, Section Three strictly defines treason against the United States: 'Treason against the United States, shall consist only in levying War against them, or in adhering to their Enemies, giving them Aid and Comfort.' It uniquely establishes an evidentiary threshold: 'No Person shall be convicted of Treason unless on the Testimony of two Witnesses to the same overt Act, or on Confession in open Court.' Congress possesses the power to declare the punishment of treason, but no attainder of treason may work corruption of blood or forfeiture except during the life of the person attained. While the text of Article Three does not explicitly delineate the power of judicial review, Alexander Hamilton articulated the principle in Federalist No. 78, and Chief Justice John Marshall authoritatively affirmed it in Marbury v. Madison (1803), ruling that the Constitution is the paramount fundamental law and that it is emphatically the province and duty of the judicial department to say what the law is, voiding statutes contrary to the Constitution."
    },
    {
        "article_id": 101,
        "article_title": "Constitution of the United States",
        "section_path": "Article IV > Federalism, Full Faith and Credit, and Interstate Relations",
        "text": "Article Four outlines the relations among the states and between each state and the federal government, constructing an integrated union while respecting dual sovereignty. Section One contains the Full Faith and Credit Clause, requiring that 'Full Faith and Credit shall be given in each State to the public Acts, Records, and judicial Proceedings of every other State.' This ensures that contracts, judgments, and legal acts recognized in one state remain valid and enforceable across state boundaries. Section Two encompasses the Privileges and Immunities Clause, guaranteeing that citizens of each state are entitled to all privileges and immunities of citizens in the several states, preventing discriminatory protectionism against non-residents. Section Two also provided for interstate extradition of fugitives from justice and contained the historical Fugitive Slave Clause (nullified by the Thirteenth Amendment). Section Three governs the admission of new states into the Union by Congress and regulates federal territories. Section Four contains the Guarantee Clause, pledging that the United States shall guarantee to every state in this Union a Republican Form of Government and shall protect each against invasion and domestic violence."
    },
    {
        "article_id": 101,
        "article_title": "Constitution of the United States",
        "section_path": "Article V > The Constitutional Amendment Mechanism",
        "text": "Article Five establishes the constitutional amendment process, creating an intentionally rigorous mechanism to alter the fundamental law without resorting to extralegal revolution. An amendment may be proposed in one of two ways: either by a two-thirds vote in both the House of Representatives and the Senate, or by a convention called for by two-thirds of the state legislatures (a method never yet successfully invoked). Once formally proposed, an amendment must be ratified either by the legislatures of three-fourths of the several states (38 of 50 states today), or by ratifying conventions in three-fourths thereof, as Congress may prescribe. Only the Twenty-First Amendment, which repealed Prohibition in 1933, utilized the state convention ratification method. Article Five placed two permanent substantive restrictions on amendments: it prohibited banning the transatlantic slave trade prior to 1808 (now moot), and established that 'no State, without its Consent, shall be deprived of its equal Suffrage in the Senate', cementing the constitutional guarantee of two senators per state into an unamendable bedrock principle."
    },
    {
        "article_id": 101,
        "article_title": "Constitution of the United States",
        "section_path": "Article VI > The Supremacy Clause, Debts, and Religious Tests Ban",
        "text": "Article Six addresses national legal continuity, constitutional supremacy, and oaths of office. Section One validated all debts contracted and engagements entered into by the United States before the adoption of the Constitution under the Articles of Confederation, reassuring domestic and foreign creditors that the new federal republic honored its financial obligations. Section Two constitutes the renowned Supremacy Clause: 'This Constitution, and the Laws of the United States which shall be made in Pursuance thereof; and all Treaties made, or which shall be made, under the Authority of the United States, shall be the supreme Law of the Land; and the Judges in every State shall be bound thereby, any Thing in the Constitution or Laws of any State to the Contrary notwithstanding.' This clause establishes that federal constitutional provisions, statutes, and treaties take precedence over conflicting state constitutions and state laws. Section Three mandates that all federal and state senators, representatives, executive officers, and judges be bound by oath or affirmation to support the Constitution, concluding with an unprecedented guarantee: 'no religious Test shall ever be required as a Qualification to any Office or public Trust under the United States.'"
    },
    {
        "article_id": 101,
        "article_title": "Constitution of the United States",
        "section_path": "Article VII > Ratification Conventions & Transmission to the States",
        "text": "Article Seven, the final article of the original Constitution, outlines the conditions for the document's legal enactment: 'The Ratification of the Conventions of nine States, shall be sufficient for the Establishment of this Constitution between the States so ratifying the Same.' This provision was audacious and legally revolutionary: the Articles of Confederation required the unanimous consent of all thirteen state legislatures for any amendment. By prescribing approval by specially elected popular conventions in nine states (a two-thirds supermajority of the thirteen states), the Philadelphia framers bypassed obstructionist state legislatures and rooted ratification directly in the sovereignty of the people. On September 17, 1787, thirty-nine of the fifty-five delegates present signed the Constitution, with George Washington presiding. It was transmitted to the Confederation Congress, which referred it to the states. Following intense ratification debates between Federalists and Anti-Federalists, New Hampshire became the critical ninth state to ratify on June 21, 1788, enabling the new constitutional government to commence operations on March 4, 1789."
    },

    # --- THE FEDERALIST PAPERS (article_id: 102) ---
    {
        "article_id": 102,
        "article_title": "Federalist Papers",
        "section_path": "Overview & The Publius Pseudonym",
        "text": "The Federalist Papers is a collection of 85 articles and essays written by Alexander Hamilton, James Madison, and John Jay under the collective pseudonym 'Publius' to promote the ratification of the United States Constitution. Published originally in New York newspapers between October 1787 and August 1788 under the title The Federalist, the collection was compiled and published as two volumes in 1788 by J. and A. McLean. The authors chose 'Publius' in honor of Publius Valerius Publicola, an ancient Roman consul who helped establish the Roman Republic after overthrowing the Tarquin monarchy. Of the 85 essays, Alexander Hamilton wrote 51, James Madison wrote 29, and John Jay wrote 5 (interrupted by severe illness). The papers provide an authoritative and profound contemporary commentary on the Constitution, dissecting republican theory, the failures of the Articles of Confederation, the necessity of an energetic central executive, and the mechanisms of checks and balances. Thomas Jefferson described The Federalist as 'the best commentary on the principles of government which ever was written', and it continues to be frequently cited by the United States Supreme Court as persuasive authority for original constitutional meaning."
    },
    {
        "article_id": 102,
        "article_title": "Federalist Papers",
        "section_path": "Federalist No. 10 > James Madison on Factionalism and the Extended Republic",
        "text": "Federalist No. 10, authored by James Madison and published on November 22, 1787, is universally acclaimed as one of the most significant works of American political philosophy. Madison addresses the grave danger posed by factions, which he defines as 'a number of citizens, whether amounting to a majority or a minority of the whole, who are united and actuated by some common impulse of passion, or of interest, adverse to the rights of other citizens, or to the permanent and aggregate interests of the community.' Madison posits that there are only two methods of curing the mischiefs of faction: by removing its causes, or by controlling its effects. Removing causes requires either destroying the liberty essential to their existence (a remedy worse than the disease) or giving every citizen the exact same opinions, passions, and interests (which is impracticable given human diversity and the unequal distribution of property). Concluding that 'the latent causes of faction are thus sown in the nature of man', Madison argues that relief must be sought in controlling their effects. In a pure democracy, a majority faction easily oppresses the minority; but in an extensive commercial republic, the greater variety of parties and interests prevents any single faction from forming a dominant oppressive majority."
    },
    {
        "article_id": 102,
        "article_title": "Federalist Papers",
        "section_path": "Federalist Nos. 15–22 > Alexander Hamilton on the Fatal Flaws of the Confederation",
        "text": "In Federalist No. 15 through No. 22, Alexander Hamilton mounts a scathing indictment of the Articles of Confederation, warning that the nation stands on the brink of humiliation, bankruptcy, and civil collapse. Hamilton identifies the fundamental defect of the Confederation as the principle of legislation for states in their corporate or collective capacities, rather than for the individual citizens who compose them. Because the national government had no direct coercive power over individuals, it was reduced to issuing financial requisitions and military requests to state legislatures, which were routinely ignored with impunity. Hamilton writes in Federalist No. 15: 'The great and radical vice in the construction of the existing Confederation is in the principle of LEGISLATION for STATES or GOVERNMENTS, in their CORPORATE or COLLECTIVE CAPACITIES, and as contradistinguished from the INDIVIDUALS of which they consist.' He argues that government implies the power of making laws, and laws require sanctions and judicial enforcement: 'If there be no penalty annexed to disobedience, the resolutions or commands which pretend to be laws will, in fact, amount to nothing more than advice or recommendation.' Hamilton emphasizes that a league of sovereign states inevitably degenerates into anarchy or interstate hostility."
    },
    {
        "article_id": 102,
        "article_title": "Federalist Papers",
        "section_path": "Federalist No. 23 > Hamilton on the Need for an Energetic National Government",
        "text": "Federalist No. 23, authored by Alexander Hamilton on December 18, 1787, addresses the necessity of a government at least equally energetic with the one proposed. Hamilton argues that the principal purposes to be answered by the Union are: the common defense of the members; the preservation of the public peace, as well against internal convulsions as external attacks; the regulation of commerce with other nations and between the states; and the superintendence of foreign intercourse. Hamilton establishes a core constitutional maxim: the means ought to be proportioned to the end. The persons from whose agency the attainment of any end is expected ought to possess the means by which it is to be attained. Hamilton writes: 'The powers of the federal government in the direction of the common defense... ought to exist without limitation, because it is impossible to foresee or define the extent and variety of national exigencies, or the correspondent extent and variety of the means which may be necessary to satisfy them.' Hamilton rejects the notion that state governments should serve as intermediaries in national defense, insisting that the federal government must directly command armies, fleets, and the financial resources required to sustain them."
    },
    {
        "article_id": 102,
        "article_title": "Federalist Papers",
        "section_path": "Federalist No. 39 > Madison on the Hybrid Republican Form of the Union",
        "text": "Federalist No. 39, written by James Madison on January 18, 1788, rigorously examines whether the proposed government is republican in character, and whether it is strictly 'national' (centralized) or 'federal' (a confederal compact of states). Madison defines a republic as 'a government which derives all its powers directly or indirectly from the great body of the people, and is administered by persons holding their offices during pleasure, for a limited period, or during good behavior.' Analyzing the Constitution across five criteria—its foundation, the sources of its powers, the operation of its powers, the extent of its powers, and the authority for amending it—Madison demonstrates that the proposed system is neither wholly national nor wholly federal, but a novel hybrid. The act of ratification is federal because it is performed by the people of each individual state acting in their sovereign capacities. The House of Representatives is national (apportioned by population), while the Senate is federal (state equality). The government acts upon individual citizens nationally, but its jurisdiction is limited to enumerated federal objects. Finally, the amendment mechanism blends both principles, requiring supermajorities of states."
    },
    {
        "article_id": 102,
        "article_title": "Federalist Papers",
        "section_path": "Federalist Nos. 47–48 > Separation of Powers & Montesquieu's Principles",
        "text": "In Federalist No. 47 and No. 48, James Madison responds to Anti-Federalist critics who argued that the proposed Constitution violated Baron de Montesquieu's famous separation of powers doctrine by improperly blending legislative, executive, and judicial authorities. Madison begins Federalist No. 47 by affirming the gravity of the maxim: 'The accumulation of all powers, legislative, executive, and judiciary, in the same hands, whether of one, a few, or many, and whether hereditary, self-appointed, or elective, may justly be pronounced the very definition of tyranny.' However, Madison conducts a close reading of Montesquieu and examines the existing state constitutions (such as Virginia, Massachusetts, and Pennsylvania) to show that Montesquieu did not mean that these departments ought to have no partial agency in, or no control over, the acts of each other. In Federalist No. 48, Madison argues that mere 'parchment barriers' defining the boundaries of each department in text are insufficient to prevent power encroachments, especially from the legislative department, which in a republic naturally possesses the greatest institutional momentum and popular influence."
    },
    {
        "article_id": 102,
        "article_title": "Federalist Papers",
        "section_path": "Federalist No. 51 > Checks and Balances & 'Ambition Counteracting Ambition'",
        "text": "Federalist No. 51, published on February 6, 1788, and authored by James Madison, contains the most famous and foundational formulation of constitutional checks and balances. Madison explains that the only practical method of maintaining the separation of powers is by contriving the interior structure of the government so that its several constituent parts may, by their mutual relations, be the means of keeping each other in their proper places. Madison writes the immortal lines: 'Ambition must be made to counteract ambition. The interest of the man must be connected with the constitutional rights of the place. It may be a reflection on human nature, that such devices should be necessary to control the abuses of government. But what is government itself, but the greatest of all reflections on human nature? If men were angels, no government would be necessary. If angels were to govern men, neither external nor internal controls on government would be necessary. In framing a government which is to be administered by men over men, the great difficulty lies in this: you must first enable the government to control the governed; and in the next place oblige it to control itself.' To achieve this, bicameralism divides the legislature, while the executive veto and judicial independence check legislative supremacy."
    },
    {
        "article_id": 102,
        "article_title": "Federalist Papers",
        "section_path": "Federalist No. 70 > Hamilton on the Case for a Unitary Executive",
        "text": "In Federalist No. 70, published on March 15, 1788, Alexander Hamilton mounts a spirited defense of a unitary executive magistrate, repudiating proposals for an executive council or plural presidency. Hamilton declares: 'Energy in the Executive is a leading character in the definition of good government. It is essential to the protection of the community against foreign attacks; it is not less essential to the steady administration of the laws; to the protection of property against those irregular and high-handed combinations which sometimes interrupt the ordinary course of justice; to the security of liberty against the enterprises and assaults of ambition, of faction, and of anarchy.' Hamilton explains that the ingredients which constitute energy in the executive are unity, duration, an adequate provision for its support, and competent powers. A plural executive inevitably produces dissension, personal animosities, and institutional paralysis during emergencies. Crucially, Hamilton notes that unity is essential for accountability: when power is divided among multiple individuals, public responsibility is obscured, making it impossible to identify and hold accountable the author of bad policies or executive misconduct."
    },
    {
        "article_id": 102,
        "article_title": "Federalist Papers",
        "section_path": "Federalist No. 78 > Hamilton on the Judiciary, 'Neither Force Nor Will', and Judicial Review",
        "text": "Federalist No. 78, authored by Alexander Hamilton on May 28, 1788, serves as the cornerstone of American judicial philosophy and the doctrine of judicial review. Hamilton defends life tenure for federal judges during good behavior, arguing that the judiciary is fundamentally the weakest and least dangerous of the three branches of government: 'The Executive not only dispenses the honors, but holds the sword of the community. The legislature not only commands the purse, but prescribes the rules by which the duties and rights of every citizen are to be regulated. The judiciary, on the contrary, has no influence over either the sword or the purse; no direction either of the strength or of the wealth of the society; and can take no active resolution whatever. It may truly be said to have neither FORCE nor WILL, but merely judgment; and must ultimately depend upon the aid of the executive arm even for the efficacy of its judgments.' Hamilton explicitly derives the doctrine of judicial review: since the Constitution is fundamental law, any legislative act contrary to it is void, and courts must declare such statutes unconstitutional to protect the will of the people expressed in the Constitution over the transitory will of the legislature."
    },
    {
        "article_id": 102,
        "article_title": "Federalist Papers",
        "section_path": "Federalist No. 84 & The Anti-Federalist Rebuttal > The Debate Over a Bill of Rights",
        "text": "Federalist No. 84, written by Alexander Hamilton, addresses the most formidable Anti-Federalist objection to the Constitution: the absence of a Bill of Rights. Hamilton presents the sophisticated Federalist defense, asserting that a bill of rights was not only unnecessary in a constitution of enumerated powers, but potentially dangerous. Hamilton argued: 'I go further, and affirm that bills of rights, in the sense and to the extent in which they are contended for, are not only unnecessary in the proposed Constitution, but would even be dangerous. They would contain various exceptions to powers not granted; and, on this very account, would afford a colorable pretext to claim more than were granted. For why declare that things shall not be done which there is no power to do? Why, for instance, should it be said that the liberty of the press shall not be restrained, when no power is given by which restrictions may be imposed?' Anti-Federalist writers like Brutus and the Federal Farmer vigorously contested this reasoning, pointing to the Supremacy Clause and the Necessary and Proper Clause as avenues for potential federal tyranny. The Anti-Federalist resistance ultimately extracted a binding political compromise: Federalists agreed to adopt a Bill of Rights during the first Congress as the condition for securing state ratifications."
    },

    # --- ARTICLES OF CONFEDERATION (article_id: 103) ---
    {
        "article_id": 103,
        "article_title": "Articles of Confederation",
        "section_path": "Historical Genesis & The Second Continental Congress (1776–1777)",
        "text": "The Articles of Confederation and Perpetual Union was an agreement among the thirteen original states of the United States of America that served as its first frame of government. Approved by the Second Continental Congress on November 15, 1777, after sixteen months of debate in York, Pennsylvania, it was sent to the states for ratification. The drafting was led by a committee chaired by John Dickinson of Pennsylvania. Formal ratification was delayed for more than three years due to bitter disputes over western land claims: landless states like Maryland, Delaware, and New Jersey refused to ratify until Virginia, New York, and Connecticut agreed to cede their expansive western territories to the common ownership of the national government. After Virginia finalized its land cession, Maryland became the final state to sign, allowing the Articles to formally take effect on March 1, 1781. The government created under the Articles reflected the intense revolutionary fear of centralized monarchical power, establishing a loose confederation characterized in Article III as 'a firm league of friendship' among sovereign states."
    },
    {
        "article_id": 103,
        "article_title": "Articles of Confederation",
        "section_path": "Unicameral Structure & State Sovereignty Under the League of Friendship",
        "text": "Under the Articles of Confederation, state sovereignty was explicitly preserved as the paramount constitutional principle. Article II declared unequivocally: 'Each state retains its sovereignty, freedom and independence, and every Power, Jurisdiction and right, which is not by this confederation expressly delegated to the United States, in Congress assembled.' The institutional structure consisted solely of a unicameral Confederation Congress. There was no independent executive branch, no national head of state, and no general federal judiciary. Each state delegation in Congress had exactly one vote, regardless of geographic size, economic wealth, or population; tiny Rhode Island held equal voting power with populous Virginia. State delegations varied from two to seven delegates, chosen annually by state legislatures, who could be recalled at any time. To pass minor resolutions required a simple majority of seven states, but major national measures—including declaring war, entering treaties, coining money, and appropriating funds—mandated the concurrence of nine states (a two-thirds supermajority). Crucially, Article XIII mandated that any amendment to the Articles required the unanimous consent of all thirteen state legislatures."
    },
    {
        "article_id": 103,
        "article_title": "Articles of Confederation",
        "section_path": "The Absence of an Independent National Executive and Judiciary",
        "text": "The complete absence of independent executive and judicial branches crippled the daily governance of the Confederation. Instead of a president or cabinet, executive functions were carried out by shifting congressional committees or poorly coordinated executive boards, such as the Board of War and the Board of Treasury. Although Congress elected a 'President of the United States in Congress Assembled' (such as John Hanson, Elias Boudinot, and John Hancock), this officer was merely an impartial presiding moderator over congressional debates, possessing no independent constitutional powers, veto authority, or appointment prerogatives. In the judicial sphere, there was no permanent supreme court or federal trial courts. The only national judicial apparatus consisted of ad hoc admiralty prize courts appointed by Congress to resolve maritime captures, and temporary arbitration tribunals established under Article IX to adjudicate boundary disputes between states. All civil and criminal laws were interpreted and enforced exclusively by state judges, leading to conflicting legal interpretations and systemic non-compliance with national treaties."
    },
    {
        "article_id": 103,
        "article_title": "Articles of Confederation",
        "section_path": "Fiscal Impotence > Requisitions, Continental Currency Depreciation, and War Debt",
        "text": "The fatal structural weakness of the Articles was its complete failure to grant Congress the power to levy taxes or collect revenue directly. To finance the Revolutionary War and maintain basic national services, Congress had to determine financial quotas and 'requisition' the funds from the state legislatures. States frequently delayed payment or refused to comply altogether; between 1781 and 1786, Congress received less than twenty percent of the revenue it formally requisitioned from the states. Lacking the power of direct taxation, the Continental Congress resorted to printing massive quantities of unbacked fiat paper money ('Continental Currency'), which triggered catastrophic hyperinflation, giving rise to the proverbial expression 'not worth a Continental'. By 1783, the national government had amassed tens of millions of dollars in unpaid domestic and foreign debts to France, Spain, and Dutch bankers. When Congress attempted to pass the Impost Amendment of 1781 to levy a modest five percent duty on foreign imports, Rhode Island cast the lone veto; a revised 1783 impost was subsequently blocked by New York, demonstrating that the unanimity rule made constitutional fiscal reform impossible."
    },
    {
        "article_id": 103,
        "article_title": "Articles of Confederation",
        "section_path": "Foreign Relations & Inter-State Trade Disputes Under the Confederation",
        "text": "In foreign policy and interstate commerce, the Confederation proved utterly incapable of protecting American national interests. Because Congress possessed no power to regulate foreign commerce, Great Britain, France, and Spain imposed harsh trade restrictions on American vessels while flooding American markets with cheap manufactured goods. The British refused to evacuate their military forts in the Northwest Territory (such as Fort Detroit and Fort Niagara), openly violating the 1783 Treaty of Paris, citing the failure of American states to compensate British loyalists. In 1784, Spain closed the lower Mississippi River and the Port of New Orleans to American navigation, strangling the commerce of western settlers in Kentucky and Tennessee. Domestically, states engaged in ruinous tariff wars against one another: New York imposed heavy landing duties on firewood from Connecticut and agricultural goods from New Jersey; New Jersey retaliated by taxing a New York lighthouse on Sandy Hook. Commercial anarchy and trade embargoes among neighboring states threatened to splinter the nascent confederation into rival regional alliances."
    },
    {
        "article_id": 103,
        "article_title": "Articles of Confederation",
        "section_path": "Shays' Rebellion (1786–1787) > Agrarian Uprising and the Catalyst for Reform",
        "text": "In late 1786 and early 1787, economic distress in rural Massachusetts culminated in Shays' Rebellion, the armed uprising that served as the decisive catalyst for the Constitutional Convention. Revolutionary War veteran Daniel Shays led four thousand armed farmers, veterans, and rural debtors in shutting down county courts in Northampton, Worcester, and Concord to prevent judicial foreclosure auctions and debtor imprisonment. Plagued by deflation, a lack of hard specie, and regressive state poll taxes enacted by the mercantile-dominated legislature in Boston, the rebels viewed their resistance as a continuation of the spirit of 1776. The Confederation Congress in New York was powerless to intervene: it had neither troops nor funds, and its call for state militias to aid Massachusetts was ignored. The rebellion was ultimately suppressed by a privately funded Boston militia led by General Benjamin Lincoln. However, Shays' Rebellion sent shockwaves of alarm through national leaders including George Washington, James Madison, and Alexander Hamilton, convincing them that the Articles could not preserve internal order and that unchecked state democracies risked descending into mob rule."
    },
    {
        "article_id": 103,
        "article_title": "Articles of Confederation",
        "section_path": "The Annapolis Convention & The Call for the Philadelphia Assembly",
        "text": "Recognizing that commercial chaos was tearing the confederacy apart, Virginia issued a call in January 1786 for an interstate convention to discuss uniform trade regulations. Twelve delegates representing five states (New York, New Jersey, Pennsylvania, Delaware, and Virginia) convened at George Mann's Tavern in Annapolis, Maryland, in September 1786. While the sparse attendance rendered the Annapolis Convention incapable of adopting substantive trade resolutions, Alexander Hamilton and James Madison seized the political opportunity. Hamilton drafted a bold formal address to the Confederation Congress and the states, recommending that a general convention of all states be called to meet in Philadelphia in May 1787. The resolution urged delegates to consider not merely trade, but 'to devise such further provisions as shall appear to them necessary to render the constitution of the Federal Government adequate to the exigencies of the Union.' On February 21, 1787, Congress officially endorsed the gathering, resolving that it was expedient that a convention be held 'for the sole and express purpose of revising the Articles of Confederation'."
    },

    # --- DECLARATION OF INDEPENDENCE (article_id: 104) ---
    {
        "article_id": 104,
        "article_title": "Declaration of Independence",
        "section_path": "The Road to Independence > From Olive Branch Petition to the Prohibitory Act",
        "text": "The United States Declaration of Independence was the pronouncement adopted by the Second Continental Congress meeting in Philadelphia, Pennsylvania, on July 4, 1776. The road to separation was prolonged and reluctant: when armed conflict erupted at Lexington, Concord, and Bunker Hill in 1775, most colonists still viewed themselves as loyal British subjects defending their constitutional liberties against a corrupt ministry. In July 1775, Congress sent the Olive Branch Petition to King George III, appealing for reconciliation and an end to hostilities. The King refused to read the petition and instead issued the Proclamation for Suppressing Rebellion and Sedition in August 1775, declaring the colonies to be in open rebellion. Parliament followed with the Prohibitory Act of December 1775, blockading American ports, seizing colonial ships, and treating American sailors as enemies. In January 1776, Thomas Paine published 'Common Sense', a radical pamphlet that sold over 150,000 copies, dismantling the legitimacy of hereditary monarchy and urging Americans to seize their historical destiny by declaring independence."
    },
    {
        "article_id": 104,
        "article_title": "Declaration of Independence",
        "section_path": "The Lee Resolution & The Creation of the Committee of Five",
        "text": "On June 7, 1776, Richard Henry Lee of Virginia formally introduced a resolution to the Continental Congress, acting on explicit instructions from the Virginia Convention. The Lee Resolution declared: 'Resolved, That these United Colonies are, and of right ought to be, free and independent States, that they are absolved from all allegiance to the British Crown, and that all political connection between them and the State of Great Britain is, and ought to be, totally dissolved.' Consideration of the resolution was postponed for three weeks to allow hesitant delegations from the middle colonies (Pennsylvania, New York, New Jersey, and Maryland) to receive instructions. In the interim, on June 11, Congress appointed the 'Committee of Five' to draft a formal declaration justifying separation: Thomas Jefferson of Virginia, John Adams of Massachusetts, Benjamin Franklin of Pennsylvania, Roger Sherman of Connecticut, and Robert R. Livingston of New York. The committee selected the 33-year-old Jefferson to prepare the initial draft due to his eloquent reputation as a stylist and political pamphleteer."
    },
    {
        "article_id": 104,
        "article_title": "Declaration of Independence",
        "section_path": "The Preamble & Natural Rights Philosophy of John Locke",
        "text": "The Preamble and statement of principles in the Declaration of Independence constitute the canonical articulation of the American political creed. Thomas Jefferson drew profoundly upon the European Enlightenment, most directly John Locke's Two Treatises of Government (1689), as well as George Mason's draft of the Virginia Declaration of Rights. Jefferson wrote: 'When in the Course of human events, it becomes necessary for one people to dissolve the political bands which have connected them with another, and to assume among the powers of the earth, the separate and equal station to which the Laws of Nature and of Nature's God entitle them, a decent respect to the opinions of mankind requires that they should declare the causes which impel them to the separation.' Locke's natural law philosophy held that rights do not originate from benevolent sovereigns or legislative statutes, but are inherent in human nature itself. By invoking 'the Laws of Nature and of Nature's God', the Declaration elevated the American dispute beyond British common law precedents into universal moral philosophy."
    },
    {
        "article_id": 104,
        "article_title": "Declaration of Independence",
        "section_path": "Self-Evident Truths, Inalienable Rights, and the Social Contract",
        "text": "The second paragraph of the Declaration contains what historians consider the most consequential sentences in American prose: 'We hold these truths to be self-evident, that all men are created equal, that they are endowed by their Creator with certain unalienable Rights, that among these are Life, Liberty and the pursuit of Happiness.--That to secure these rights, Governments are instituted among Men, deriving their just powers from the consent of the governed.' Jefferson modified Locke's classical triad of 'life, liberty, and estate (property)' to 'the pursuit of Happiness', emphasizing human flourishing and self-determination. The passage encapsulates the social contract theory: government is not a divine right of rulers, but an instrumental creation of the sovereign citizenry designed specifically to safeguard their preexisting natural rights. Whenever any form of government becomes destructive of these ends, it is the right of the people to alter or to abolish it, and to institute new government founded on principles most likely to effect their safety and happiness."
    },
    {
        "article_id": 104,
        "article_title": "Declaration of Independence",
        "section_path": "The Indictment > 27 Systematic Grievances Against King George III",
        "text": "The largest portion of the Declaration consists of an extensive, legalistic indictment listing twenty-seven specific grievances against King George III. Deliberately directing their accusations against the King rather than Parliament, the framers emphasized that the colonies had never acknowledged parliamentary supremacy, viewing their historical allegiance as owed solely to the British Crown. The grievances are organized into three broad categories. First, abuses of legislative authority: the King refused his assent to necessary public laws, dissolved colonial legislative assemblies for opposing royal prerogatives, and suspended colonial charters. Second, judicial and military tyranny: he made judges dependent on his will alone for their tenure and salaries, kept standing armies among the people in times of peace without legislative consent, quartered armed troops in private homes, and granted British soldiers mock trials for murder. Third, economic and martial warfare: cutting off American trade with the world, imposing taxes without consent ('No taxation without representation'), depriving colonists of trial by jury, transporting citizens overseas for trial, waging war, burning towns, and hiring foreign Hessian mercenaries to ravage the country."
    },
    {
        "article_id": 104,
        "article_title": "Declaration of Independence",
        "section_path": "The Doctrine of the Right of Revolution & Justification of Separation",
        "text": "The Declaration explicitly establishes the moral and legal threshold for the Right of Revolution, distinguishing justifiable resistance from capricious rebellion: 'Prudence, indeed, will dictate that Governments long established should not be changed for light and transient causes; and accordingly all experience hath shewn, that mankind are more disposed to suffer, while evils are sufferable, than to right themselves by abolishing the forms to which they are accustomed. But when a long train of abuses and usurpations, pursuing invariably the same Object evinces a design to reduce them under absolute Despotism, it is their right, it is their duty, to throw off such Government, and to provide new Guards for their future security.' The document underscores that the colonies had repeatedly appealed to the British people and Crown through humble petitions, only to be answered by repeated injury: 'A Prince whose character is thus marked by every act which may define a Tyrant, is unfit to be the ruler of a free people.' Separation was therefore not a precipitous coup, but an unavoidable moral obligation."
    },
    {
        "article_id": 104,
        "article_title": "Declaration of Independence",
        "section_path": "July 4, 1776 Approval, Engrossment, and Enduring Constitutional Influence",
        "text": "On July 2, 1776, Congress voted twelve to zero (with New York abstaining) to approve Richard Henry Lee's resolution of independence; John Adams wrote jubilantly that July 2 would be celebrated by succeeding generations as the great anniversary festival. Over the next two days, Congress debated and edited Jefferson's draft, cutting roughly one-fourth of the text, including an impassioned passage condemning the King for perpetuating the slave trade. On July 4, 1776, the revised Declaration of Independence was formally approved and ordered printed by John Dunlap. On August 2, the document was signed by fifty-six delegates on parchment engrossed by Timothy Matlack, headed by the bold signature of John Hancock, President of Congress. The signers concluded with the solemn pledge: 'And for the support of this Declaration, with a firm reliance on the protection of divine Providence, we mutually pledge to each other our Lives, our Fortunes and our sacred Honor.' The Declaration's egalitarian promise of 'all men are created equal' provided the moral ammunition for subsequent American reform movements, including the abolitionist crusade, the Seneca Falls women's rights convention of 1848, and the Civil Rights Movement."
    },

    # --- CONSTITUTIONAL CONVENTION (article_id: 105) ---
    {
        "article_id": 105,
        "article_title": "Constitutional Convention (United States)",
        "section_path": "Assembly at the Pennsylvania State House in Philadelphia (May 1787)",
        "text": "The Constitutional Convention convened in the Assembly Room of the Pennsylvania State House (now known as Independence Hall) in Philadelphia from May 25 to September 17, 1787. Fifty-five delegates representing twelve states attended; Rhode Island boycotted the convention, fearing that a centralized national government would undermine its paper currency and state autonomy. Although the Confederation Congress had authorized the meeting solely for the 'express purpose of revising the Articles of Confederation', nationalist delegates led by James Madison of Virginia and Alexander Hamilton of New York had resolved from the outset to discard the Articles entirely and draft a new constitutional charter. The delegates comprised an extraordinary concentration of political talent, legal scholarship, and practical statecraft, including revolutionary leaders, governors, judges, and thirty-four trained lawyers. Thomas Jefferson, observing the proceedings from his diplomatic post in Paris, famously referred to the gathering as 'an assembly of demigods'."
    },
    {
        "article_id": 105,
        "article_title": "Constitutional Convention (United States)",
        "section_path": "George Washington's Presiding Role & The Mandate of Secrecy",
        "text": "On the convention's opening day, May 25, 1787, George Washington was unanimously elected president of the convention. Washington's immense national stature, gravitas, and moral authority as the victorious Commander in Chief of the Continental Army conferred unassailable legitimacy upon the assembly. Although Washington rarely participated in floor debates, his presence in the presiding chair lent solemnity to the discussions and kept factional tempers in check. Immediately following Washington's election, the delegates adopted rigorous procedural rules, including a strict rule of secrecy. Windows were nailed shut despite sweltering summer heat, and sentries were placed at the doors. Delegates were forbidden from publishing notes, speaking to the press, or sharing the daily debates with outside correspondents. The secrecy rule proved pivotal to the convention's ultimate success: it shielded delegates from external political lobbying and state legislative scrutiny, allowing them to freely propose radical concepts, change their minds in response to debate, and forge compromises that would have been politically untenable in public view."
    },
    {
        "article_id": 105,
        "article_title": "Constitutional Convention (United States)",
        "section_path": "The Virginia Plan > James Madison and Edmund Randolph's Nationalist Model",
        "text": "On May 29, 1787, Virginia Governor Edmund Randolph formally presented the Virginia Plan, drafted primarily by James Madison during his months of intensive historical study at Montpelier. The Virginia Plan fundamentally shifted the debate from amending the Articles to designing an entirely new national government. It proposed a powerful tripartite government with legislative, executive, and judicial branches. Most controversially, it called for a bicameral legislature in which representation in both houses would be apportioned according to population or tax contributions, rather than the equal one-state-one-vote rule of the Articles. The lower house would be elected directly by the people, and the lower house would then elect the members of the upper house from nominees proposed by state legislatures. The national legislature was granted sweeping authority to legislate 'in all cases to which the separate states are incompetent' and possessed an extraordinary power: the negative (veto) over all state laws contrary to the union. The plan also proposed a 'Council of Revision' composed of the executive and federal judges to review legislative acts."
    },
    {
        "article_id": 105,
        "article_title": "Constitutional Convention (United States)",
        "section_path": "The New Jersey Plan > William Paterson's Defense of Small-State Equality",
        "text": "The Virginia Plan's proportional representation model provoked fierce resistance from delegates representing smaller states (New Jersey, Delaware, Connecticut, and Maryland), who feared their political voices would be entirely swallowed by Virginia, Pennsylvania, and Massachusetts. On June 15, 1787, William Paterson of New Jersey introduced the counter-proposal known as the New Jersey Plan (or the Small State Plan). Paterson argued that the convention had no legal mandate to dismantle the Articles, and that state equality was fundamental to federalism. The New Jersey Plan retained the unicameral Congress with equal state representation, but significantly expanded federal powers: it granted Congress the authority to levy import duties and stamp taxes, regulate foreign and interstate commerce, and enforce requisitions against delinquent states using military coercion. It proposed a plural executive elected by Congress and a supreme judicial tribunal. Paterson asserted that the small states would never submit to proportional representation, while large-state champions like James Wilson of Pennsylvania countered that equal voting allowed a minority of the population to rule the majority."
    },
    {
        "article_id": 105,
        "article_title": "Constitutional Convention (United States)",
        "section_path": "The Connecticut Compromise (The Great Compromise) by Roger Sherman",
        "text": "By late June 1787, the convention had reached a bitter deadlock over representation that threatened to dissolve the gathering in failure. On July 5, a 'Grand Committee' consisting of one delegate from each state presented a proposal championed by Roger Sherman and Oliver Ellsworth of Connecticut, known to history as the Connecticut Compromise or the Great Compromise. Sherman proposed a dual solution blending proportional and equal representation: the House of Representatives would be apportioned according to population (one representative for every 40,000 inhabitants), satisfying the large states and directly reflecting democratic popular sovereignty. All bills for raising revenue or appropriating money had to originate exclusively in the House. In the Senate, each state would have equal representation (two senators), satisfying the small states and preserving federalist state equality. On July 16, 1787, the Great Compromise passed by the narrowest margin: five states in favor (Connecticut, New Jersey, Delaware, Maryland, North Carolina), four against (Pennsylvania, Virginia, South Carolina, Georgia), and Massachusetts divided. This compromise saved the convention from collapse."
    },
    {
        "article_id": 105,
        "article_title": "Constitutional Convention (United States)",
        "section_path": "The Conflict Over Slavery > The Three-Fifths Clause and the Slave Trade Compromise",
        "text": "The most morally fraught and intractable debates at the convention involved the institution of slavery, pitting northern delegates against southern slaveholding delegates led by Charles Cotesworth Pinckney and John Rutledge of South Carolina. When proportional representation in the House was established, southern delegates insisted that enslaved persons should be counted equally with free persons to maximize southern legislative power. Northern delegates, such as Gouverneur Morris of Pennsylvania, reacted with outrage, declaring: 'Upon what principle is it that the slaves shall be computed in the representation? Are they men? Then make them citizens and let them vote. Are they property? Why then is no other property included?' The convention adopted the Three-Fifths Compromise: representation and direct taxation would be apportioned by adding to the whole number of free persons 'three fifths of all other Persons'. To prevent southern walkouts, the delegates also adopted the Slave Trade Compromise (Article I, Section 9), forbidding Congress from prohibiting the transatlantic slave trade until 1808, while permitting a tax of up to ten dollars on each imported person. Finally, they enacted the Fugitive Slave Clause (Article IV, Section 2), requiring the return of escaped enslaved individuals."
    },
    {
        "article_id": 105,
        "article_title": "Constitutional Convention (United States)",
        "section_path": "The Committees of Detail and Style > Gouverneur Morris and Preamble Drafting",
        "text": "Having resolved the primary structural compromises, the convention adjourned from July 26 to August 6 while the five-member Committee of Detail (John Rutledge, Edmund Randolph, Nathaniel Gorham, Oliver Ellsworth, and James Wilson) drafted a complete working constitutional text of twenty-three articles based on the resolutions passed on the floor. After five weeks of section-by-section debates and amendments, the convention appointed the Committee of Style and Arrangement on September 8 to polish the prose: William Samuel Johnson, Alexander Hamilton, James Madison, Rufus King, and Gouverneur Morris. The actual drafting was entrusted almost entirely to Gouverneur Morris of Pennsylvania, who was regarded as the most gifted stylist in the assembly. Morris condensed twenty-three articles into seven crisp, elegant articles. Most famously, Morris completely rewrote the Preamble. The Committee of Detail's draft had begun: 'We the people of the States of New-Hampshire, Massachusetts, Rhode-Island...' Morris replaced this with: 'We the People of the United States...', creating an enduring linguistic monument that emphasized a single national citizenry rather than a confederation of separate states."
    },
    {
        "article_id": 105,
        "article_title": "Constitutional Convention (United States)",
        "section_path": "September 17, 1787 > Final Signing, Dissents, and Benjamin Franklin's Speech",
        "text": "On Monday, September 17, 1787, the delegates assembled for the final session to sign the engrossed Constitution. Three prominent delegates refused to sign: George Mason of Virginia (who objected to the absence of a Bill of Rights and excessive central power), Edmund Randolph of Virginia (who feared political backlash in his home state), and Elbridge Gerry of Massachusetts. To foster unity, Benjamin Franklin, at eighty-one the venerable elder statesman of the convention, delivered a speech read by James Wilson: 'I confess that there are several parts of this constitution which I do not at present approve, but I am not sure I shall never approve them... I agree to this Constitution with all its faults, if they are such; because I think a general Government necessary for us... I doubt too whether any other Convention we can obtain, may be able to make a better Constitution.' Thirty-nine delegates stepped forward to sign by state order. While the last members were signing, Franklin observed the half-sun carved into the back of Washington's presiding chair, famously remarking: 'I have often and often in the course of the Session... looked at that behind the President without being able to tell whether it was rising or setting: But now at length I have the happiness to know that it is a rising and not a setting Sun.'"
    },

    # --- BILL OF RIGHTS (article_id: 106) ---
    {
        "article_id": 106,
        "article_title": "Bill of Rights (United States)",
        "section_path": "Anti-Federalist Demands & The Massachusetts Compromise Pledges",
        "text": "The United States Bill of Rights comprises the first ten amendments to the United States Constitution, ratified on December 15, 1791. It was born out of the fierce ratification debates of 1787–1788 between Federalists and Anti-Federalists. Anti-Federalist leaders like Patrick Henry, George Mason, and Richard Henry Lee rallied public sentiment against the new charter, arguing that the creation of a vast federal government armed with taxing power, a standing army, and the Supremacy Clause would inevitably crush individual liberties unless restrained by an explicit enumeration of rights. In key battleground states like Massachusetts, Virginia, and New York, the Constitution faced imminent defeat. The impasse was broken in February 1788 through the 'Massachusetts Compromise': moderate Federalists agreed to ratify the Constitution unconditionally, but accompanied ratification with a solemn pledge that the first federal Congress would immediately draft amendments guaranteeing individual liberties. Virginia and New York followed suit, recommending dozens of specific rights to be enshrined in the fundamental law."
    },
    {
        "article_id": 106,
        "article_title": "Bill of Rights (United States)",
        "section_path": "James Madison's Leadership in the First United States Congress (1789)",
        "text": "Having originally opposed a bill of rights in Federalist No. 84, James Madison underwent a pragmatic political evolution. Recognizing that fulfilling the ratification pledges was essential to reconcile the disaffected public and deprive radical Anti-Federalists of a pretext to call a second constitutional convention to dismantle the government, Madison assumed the role of legislative champion. Serving as a representative from Virginia in the First United States Congress in Federal Hall, New York City, Madison rose on June 8, 1789, to introduce a series of amendments compiled from over two hundred state proposals. Madison advocated weaving the amendments directly into the original constitutional text, but Roger Sherman persuaded Congress to append them at the end as separate articles. On September 25, 1789, Congress approved twelve proposed amendments by two-thirds majorities in both chambers and transmitted them to the states. The first two proposals (regarding congressional apportionment and congressional compensation) failed to achieve immediate ratification, though the compensation amendment was eventually ratified 202 years later in 1992 as the Twenty-Seventh Amendment. Articles Three through Twelve became the Ten Amendments of the Bill of Rights."
    },
    {
        "article_id": 106,
        "article_title": "Bill of Rights (United States)",
        "section_path": "First Amendment > The Establishment Clause, Free Exercise, Speech, and Press",
        "text": "The First Amendment provides foundational protections for intellectual, religious, and political freedom: 'Congress shall make no law respecting an establishment of religion, or prohibiting the free exercise thereof; or abridging the freedom of speech, or of the press; or the right of the people peaceably to assemble, and to petition the Government for a redress of grievances.' The religion clauses establish a twin mandate: the Establishment Clause erects a barrier against state-sponsored religion and official ecclesiastical preference (what Jefferson later termed a 'wall of separation between church and state'), while the Free Exercise Clause protects individual conscience and worship from discriminatory state intrusion. Freedom of speech and of the press prohibits prior restraints on publication and shields robust, uninhibited public debate from political censorship, serving as the bedrock for self-governing democracy. Peaceful assembly and petition protect civic organizing, protests, and citizens' direct engagement with their elected representatives."
    },
    {
        "article_id": 106,
        "article_title": "Bill of Rights (United States)",
        "section_path": "Second & Third Amendments > Well Regulated Militia, Arms, and Troop Quartering",
        "text": "The Second Amendment states: 'A well regulated Militia, being necessary to the security of a free State, the right of the people to keep and bear Arms, shall not be infringed.' Grounded in ancient English common law and colonial fears of professional standing armies, the amendment linked the preservation of liberty to a citizen militia capable of defense against foreign invasion and domestic tyranny. In District of Columbia v. Heller (2008) and McDonald v. Chicago (2010), the Supreme Court affirmed that the Second Amendment protects an individual right to possess a firearm unconnected with service in a militia, traditionally for self-defense within the home. The Third Amendment addresses a specific revolutionary grievance directly cited in the Declaration of Independence: 'No Soldier shall, in time of peace be quartered in any house, without the consent of the Owner, nor in time of war, but in a manner to be prescribed by law.' Reflecting early American resistance to the British Quartering Acts, the Third Amendment enshrines the sanctity and privacy of the domestic residence against military intrusion."
    },
    {
        "article_id": 106,
        "article_title": "Bill of Rights (United States)",
        "section_path": "Fourth Amendment > Protection from Unreasonable Searches, Seizures, and Warrants",
        "text": "The Fourth Amendment safeguards personal privacy and property from arbitrary government intrusion: 'The right of the people to be secure in their persons, houses, papers, and effects, against unreasonable searches and seizures, shall not be violated, and no Warrants shall issue, but upon probable cause, supported by Oath or affirmation, and particularly describing the place to be searched, and the persons or things to be seized.' The amendment arose from colonial outrage over British 'writs of assistance'—general search warrants utilized by customs officers in Boston to enter homes and warehouses at will to search for smuggled goods, famously denounced by James Otis in 1761 as 'the worst instrument of arbitrary power'. The Fourth Amendment requires that searches generally be authorized by a neutral magistrate upon a sworn showing of probable cause, specifying the exact physical premises and items sought. In twentieth-century jurisprudence, it established the 'reasonable expectation of privacy' standard (Katz v. United States) and the exclusionary rule (Mapp v. Ohio), which prohibits the admission of illegally seized evidence in criminal prosecutions."
    },
    {
        "article_id": 106,
        "article_title": "Bill of Rights (United States)",
        "section_path": "Fifth & Sixth Amendments > Due Process, Double Jeopardy, and Fair Jury Trials",
        "text": "The Fifth and Sixth Amendments establish comprehensive procedural protections for individuals accused of crimes. The Fifth Amendment mandates grand jury indictments for capital crimes, prohibits double jeopardy (being tried twice for the same offense), forbids compulsory self-incrimination ('pleading the Fifth'), guarantees that no person shall be 'deprived of life, liberty, or property, without due process of law', and encompasses the Takings Clause, barring the seizure of private property for public use without just compensation. The Sixth Amendment guarantees the rights of the criminal defendant: a speedy and public trial by an impartial jury of the state and district wherein the crime was committed; notice of the nature and cause of the accusation; the right to confront and cross-examine adverse witnesses; compulsory process for obtaining favorable witnesses; and the fundamental right to the Assistance of Counsel for defense (incorporated in Gideon v. Wainwright)."
    },
    {
        "article_id": 106,
        "article_title": "Bill of Rights (United States)",
        "section_path": "Seventh & Eighth Amendments > Civil Common Law Juries and Cruel & Unusual Punishment",
        "text": "The Seventh Amendment preserves the right to a jury trial in federal civil suits at common law where the value in controversy exceeds twenty dollars, and stipulates that no fact tried by a jury shall be otherwise re-examined in any court of the United States than according to the rules of the common law. The Eighth Amendment protects individuals within the penal system: 'Excessive bail shall not be required, nor excessive fines imposed, nor cruel and unusual punishments inflicted.' Borrowed directly from the English Bill of Rights of 1689 and George Mason's Virginia Declaration of Rights, the Eighth Amendment restricts judicial discretion in bail determination and proscribes barbaric, disproportionate, or torture-based punishments, evolving with what the Supreme Court termed 'the evolving standards of decency that mark the progress of a maturing society' (Trop v. Dulles)."
    },
    {
        "article_id": 106,
        "article_title": "Bill of Rights (United States)",
        "section_path": "Ninth & Tenth Amendments > Unenumerated Rights and Reserved State Police Powers",
        "text": "The Ninth and Tenth Amendments conclude the Bill of Rights by addressing structural federalism and the danger Hamilton raised in Federalist No. 84: that enumerating certain rights might imply that any unlisted rights were forfeited to the state. The Ninth Amendment declares: 'The enumeration in the Constitution, of certain rights, shall not be construed to deny or disparage others retained by the people.' This establishes that human rights are not exhaustive in constitutional text, serving as a basis for fundamental unenumerated rights, such as marital privacy, bodily autonomy, and travel. The Tenth Amendment reinforces the principle of limited government: 'The powers not delegated to the United States by the Constitution, nor prohibited by it to the States, are reserved to the States respectively, or to the people.' This reserved powers clause affirms dual sovereignty, confirming that state governments retain general 'police powers' to regulate the health, safety, welfare, and morals of their citizens, while the federal government operates strictly within its delegated enumerated sphere."
    },

    # --- ALEXANDER HAMILTON (article_id: 107) ---
    {
        "article_id": 107,
        "article_title": "Alexander Hamilton",
        "section_path": "Revolutionary War Service & Aide-de-Camp to George Washington",
        "text": "Alexander Hamilton (January 11, 1755 or 1757 – July 12, 1804) was an American military officer, statesman, and Founding Father who served as the first Secretary of the Treasury from 1789 to 1795. Born out of wedlock in Charlestown, Nevis, in the British West Indies, and orphaned as a child, Hamilton demonstrated precocious literary and financial brilliance that prompted local merchants to fund his education at King's College (now Columbia University) in New York City. When the Revolutionary War broke out, Hamilton raised a New York provincial artillery company and demonstrated exceptional tactical skill in the battles of Harlem Heights, White Plains, and Princeton. In March 1777, General George Washington appointed the 22-year-old Hamilton as his confidential aide-de-camp with the rank of lieutenant colonel. For four critical years, Hamilton drafted Washington's strategic correspondence, negotiated with state governors and Congress, and became an indispensable military intellect. Eager for combat glory, Hamilton persuaded Washington to grant him field command at the Siege of Yorktown in October 1781, where he led a daring nighttime bayonet assault that captured Redoubt No. 10, precipitating the British surrender."
    },
    {
        "article_id": 107,
        "article_title": "Alexander Hamilton",
        "section_path": "The Federalist Papers & Defense of the Constitutional Architecture",
        "text": "Following the war, Hamilton established a thriving law practice in New York City, founded the Bank of New York in 1784, and served as a delegate to the Confederation Congress. His firsthand experience witnessing the Continental Army starve at Valley Forge due to congressional bankruptcy made Hamilton an uncompromising nationalist, convinced that a powerful central government was essential for national survival. At the Annapolis Convention in 1786, Hamilton drafted the resolution calling for the Philadelphia Constitutional Convention. In Philadelphia in 1787, Hamilton was the sole signer from New York, as his fellow delegates Robert Yates and John Lansing departed early in protest against a strong national government. Following the convention, Hamilton conceived and coordinated the monumental campaign of The Federalist, authoring 51 of the 85 essays. In essays such as Nos. 1, 15–22, 23, 70, and 78, Hamilton masterfully defended executive energy, federal taxing power, national commerce, and an independent judicial branch capable of judicial review."
    },
    {
        "article_id": 107,
        "article_title": "Alexander Hamilton",
        "section_path": "First Secretary of the Treasury & The 1790 Report on Public Credit",
        "text": "In September 1789, President George Washington appointed Alexander Hamilton as the nation's first Secretary of the Treasury. The new republic faced an economic abyss: nearly $80 million in unpaid war debts, worthless currency, and no national revenue mechanism. In January 1790, Hamilton delivered his landmark 'Report on Public Credit' to Congress, presenting a revolutionary financial program that laid the foundation of modern American commercial capitalism. Hamilton proposed funding the national debt at par (face value), consolidating all outstanding federal debt instruments into interest-bearing federal bonds, and—most controversially—assuming the individual war debts of the states ($25 million) into a unified federal debt. Hamilton argued that a well-funded national debt was not a curse, but a powerful national adhesive: 'If it is properly funded and spent, a national debt will be to us a national blessing.' By tying the financial fortunes of wealthy domestic and foreign bondholders directly to the success of the federal government, Hamilton ensured that creditors had a vested personal interest in the stability and taxing power of the United States."
    },
    {
        "article_id": 107,
        "article_title": "Alexander Hamilton",
        "section_path": "The First Bank of the United States & The Doctrine of Implied Powers",
        "text": "In December 1790, Hamilton submitted his 'Report on a National Bank', proposing the creation of the Bank of the United States, a semi-private central bank capitalized at $10 million. The Bank would serve as the federal government's fiscal agent, store public revenues, issue stable paper banknotes redeemable in gold or silver, and provide credit to burgeoning commercial enterprises. The proposal provoked a fierce constitutional crisis in Washington's cabinet. Secretary of State Thomas Jefferson and Representative James Madison argued for 'strict constructionism', contending that because the Constitution nowhere explicitly mentions the power to charter a corporation or a bank, the measure was unconstitutional. Washington asked Hamilton for his defense, and in February 1791 Hamilton produced his immortal opinion on the constitutionality of the bank. Hamilton articulated the doctrine of 'implied powers' based on the Necessary and Proper Clause, arguing that sovereign governments possess inherent means to achieve their delegated ends: 'Every power vested in a government is in its nature sovereign, and includes, by force of the term, a right to employ all the means requisite and fairly applicable to the attainment of the ends of such power.' Persuaded by Hamilton's reasoning, Washington signed the bank bill."
    },
    {
        "article_id": 107,
        "article_title": "Alexander Hamilton",
        "section_path": "The Compromise of 1790 > Assumption of Debt and the Potomac Capital Site",
        "text": "Hamilton's assumption proposal sparked intense regional antagonism: southern states like Virginia, Maryland, and Georgia, which had largely paid off their war debts through land sales, bitterly objected to being taxed to bail out northern states like Massachusetts and New York. By June 1790, Congress had rejected assumption, and the young government faced political deadlock. In late June 1790, Thomas Jefferson hosted a private dinner at his lodgings on Maiden Lane in New York City with Hamilton and James Madison. Over dinner, the three statesmen struck the legendary 'Compromise of 1790' (popularized as 'The Room Where It Happened'). Hamilton agreed to use his influence among northern congressmen to support relocating the permanent national capital to the South on the Potomac River (with a ten-year temporary capital in Philadelphia), in exchange for Madison and Jefferson agreeing not to oppose the federal assumption of state debts and allowing several southern congressmen to switch their votes. The resulting Residence Act and Funding Act of 1790 resolved the crisis, established Washington, D.C., and restored the nation's international credit rating."
    },
    {
        "article_id": 107,
        "article_title": "Alexander Hamilton",
        "section_path": "Political Philosophy, The Federalist Party, and the 1804 Duel with Aaron Burr",
        "text": "Hamilton's financial vision and expansive interpretation of national power catalyzed the formation of the First Party System in the United States, pitting Hamilton's Federalist Party (which favored a strong central government, manufacturing, commercial banking, and a pro-British foreign policy) against Jefferson and Madison's Democratic-Republican Party (which advocated agrarianism, states' rights, and sympathy with revolutionary France). In December 1791, Hamilton submitted his 'Report on Manufactures', an visionary blueprint urging industrial development, tariffs, and government infrastructure investments. Resigning from the Treasury in 1795, Hamilton remained a powerful leader of the Federalist Party. In the contentious presidential election of 1800, when Thomas Jefferson and Aaron Burr tied in the Electoral College, Hamilton famously endorsed Jefferson as 'by far not so dangerous a man', viewing Burr as unprincipled and ambitious. Four years later, during the 1804 New York gubernatorial election, Hamilton opposed Burr's candidacy. Following published remarks in which Hamilton questioned Burr's character, Burr challenged Hamilton to a duel. On the morning of July 11, 1804, in Weehawken, New Jersey, Burr mortally wounded Hamilton, who died the following day at age forty-seven, leaving an indelible imprint on American constitutionalism and financial institutions."
    }
]


def generate_corpus(output_path: str):
    os.makedirs(os.path.dirname(output_path), exist_ok=True)
    
    # Load existing sample corpus if present to preserve initial scientific chunks
    existing_chunks = []
    if os.path.exists(output_path):
        try:
            with open(output_path, "r", encoding="utf-8") as f:
                existing_chunks = json.load(f)
            print(f"Loaded {len(existing_chunks)} existing chunks from: {output_path}")
        except Exception as e:
            print(f"Could not read existing chunks: {e}")
            existing_chunks = []

    # Preserve any chunks that are not part of our new articles
    kept_chunks = [c for c in existing_chunks if c.get("article_id", 0) not in [101, 102, 103, 104, 105, 106, 107]]
    
    # Counter for chunk_id
    start_chunk_id = 2000001
    new_records = []

    for raw in CONSTITUTION_CHUNKS:
        embedding = compute_embedding(f"{raw['article_title']} {raw['section_path']} {raw['text']}")
        record = {
            "chunk_id": start_chunk_id,
            "article_id": raw["article_id"],
            "article_title": raw["article_title"],
            "section_path": raw["section_path"],
            "stratum": 0, # Stratum A Deep
            "text": raw["text"],
            "vector": embedding
        }
        new_records.append(record)
        start_chunk_id += 1

    combined = kept_chunks + new_records
    
    with open(output_path, "w", encoding="utf-8") as f:
        json.dump(combined, f, indent=2)

    print(f"Successfully generated {len(new_records)} US Constitution chunks.")
    print(f"Total corpus chunks in {output_path}: {len(combined)}")

if __name__ == "__main__":
    out_dir = os.path.join(os.path.dirname(__file__), "..", "..", "data", "sample_corpus.json")
    generate_corpus(os.path.abspath(out_dir))
